"""
REVI AI Service — Redis Stream Consumer (v2 — Priority Queue + Fallback)

Priority-aware consumer that drains streams in strict order:
  audio:critical → audio:high → audio:normal

Integrates rule-based fallback when AI model fails.
"""

import asyncio
import json
import logging
import time
from typing import Optional

import redis.asyncio as aioredis

from .config import settings
from .inference import get_model
from .audio_utils import preprocess_audio
from .severity import compute_severity
from .rule_based_classifier import rule_based_classify

logger = logging.getLogger("revi.redis_consumer")

PRIORITY_STREAMS = ["audio:critical", "audio:high", "audio:normal"]


class RedisStreamConsumer:
    def __init__(self):
        self.redis: Optional[aioredis.Redis] = None
        self.is_running = False
        self.consumer_name = f"ai-worker-{id(self)}"
        self.processed_count = 0
        self.error_count = 0
        self.fallback_count = 0
        self._ai_consecutive_failures = 0
        self._ai_circuit_open = False
        self._ai_circuit_open_until = 0.0

    async def connect(self):
        self.redis = aioredis.Redis(
            host=settings.redis_host,
            port=settings.redis_port,
            password=settings.redis_password,
            decode_responses=True,
        )
        # Create consumer groups for all priority streams
        for stream in PRIORITY_STREAMS:
            try:
                await self.redis.xgroup_create(
                    name=stream,
                    groupname=settings.redis_consumer_group,
                    id="0", mkstream=True,
                )
                logger.info(f"Created consumer group on '{stream}'")
            except aioredis.ResponseError as e:
                if "BUSYGROUP" not in str(e):
                    raise
        logger.info(f"Consumer '{self.consumer_name}' connected (priority-aware)")

    async def start(self):
        if not self.redis:
            await self.connect()
        self.is_running = True
        recovery_task = asyncio.create_task(self._recovery_loop())
        metrics_task = asyncio.create_task(self._metrics_loop())
        try:
            while self.is_running:
                try:
                    processed_any = False
                    # Drain in strict priority order
                    for stream in PRIORITY_STREAMS:
                        messages = await self.redis.xreadgroup(
                            groupname=settings.redis_consumer_group,
                            consumername=self.consumer_name,
                            streams={stream: ">"},
                            count=settings.ai_batch_size,
                            block=500,  # Short block per stream for priority fairness
                        )
                        if messages:
                            processed_any = True
                            for stream_name, entries in messages:
                                for entry_id, fields in entries:
                                    await self._process_single(entry_id, fields, stream)
                            break  # Go back to highest priority after processing

                    if not processed_any:
                        await asyncio.sleep(0.1)

                except aioredis.ConnectionError:
                    logger.error("Redis connection lost, reconnecting…")
                    await asyncio.sleep(5)
                    await self.connect()
                except Exception as e:
                    logger.error(f"Consumer loop error: {e}")
                    self.error_count += 1
                    await asyncio.sleep(1)
        finally:
            recovery_task.cancel()
            metrics_task.cancel()
            for task in [recovery_task, metrics_task]:
                try:
                    await task
                except asyncio.CancelledError:
                    pass

    async def _process_single(self, entry_id: str, fields: dict, stream: str):
        call_id = fields.get("call_id", "unknown")
        chunk_seq = fields.get("chunk_seq", "0")
        audio_b64 = fields.get("audio_data", "")
        priority = fields.get("priority", "normal")

        try:
            audio = preprocess_audio(audio_b64)
            if audio is None:
                await self.redis.xack(stream, settings.redis_consumer_group, entry_id)
                return

            # Decide: AI model or rule-based fallback
            result = await self._classify_with_fallback(audio)

            sev = compute_severity(result["emotion"], result["confidence"], call_id)

            await self.redis.xadd(
                settings.redis_results_stream,
                {
                    "call_id": call_id,
                    "chunk_seq": str(chunk_seq),
                    "emotion": result["emotion"],
                    "confidence": str(result["confidence"]),
                    "severity": str(sev["severity"]),
                    "severity_level": sev["severity_level"],
                    "should_escalate": str(sev["should_escalate"]),
                    "consecutive_count": str(sev["consecutive_count"]),
                    "probabilities": json.dumps(result["probabilities"]),
                    "inference_time_ms": str(result["inference_time_ms"]),
                    "model_version": result.get("model_version", "v1.0"),
                    "worker_id": self.consumer_name,
                    "is_fallback": str(result.get("is_fallback", False)),
                    "source_priority": priority,
                },
                maxlen=settings.redis_stream_maxlen, approximate=True,
            )
            await self.redis.xack(stream, settings.redis_consumer_group, entry_id)
            self.processed_count += 1

            log_level = logging.WARNING if priority == "critical" else logging.DEBUG
            logger.log(
                log_level,
                f"Processed [{priority}]: call={call_id} emotion={result['emotion']} "
                f"sev={sev['severity']:.1f} fallback={result.get('is_fallback', False)}"
            )
        except Exception as e:
            self.error_count += 1
            logger.error(f"Process error: call={call_id} stream={stream} error={e}")

    async def _classify_with_fallback(self, audio) -> dict:
        """
        Try AI model first. If it fails or circuit is open, use rule-based fallback.
        Circuit breaker: 3 consecutive AI failures → open for 60s → half-open test.
        """
        # Check circuit breaker
        if self._ai_circuit_open:
            if time.time() < self._ai_circuit_open_until:
                self.fallback_count += 1
                return rule_based_classify(audio)
            else:
                logger.info("AI circuit breaker: half-open, testing model…")
                self._ai_circuit_open = False

        # Try AI model
        model = get_model()
        if not model.is_loaded:
            self.fallback_count += 1
            return rule_based_classify(audio)

        try:
            result = model.predict(audio)
            self._ai_consecutive_failures = 0  # Reset on success
            result["is_fallback"] = False
            return result
        except Exception as e:
            self._ai_consecutive_failures += 1
            logger.warning(
                f"AI inference failed ({self._ai_consecutive_failures}/3): {e}"
            )
            if self._ai_consecutive_failures >= 3:
                self._ai_circuit_open = True
                self._ai_circuit_open_until = time.time() + 60.0
                logger.error("AI circuit breaker OPEN — switching to rule-based fallback for 60s")
                await self._publish_alert("ai_circuit_open",
                    f"AI model circuit breaker opened after {self._ai_consecutive_failures} failures")

            self.fallback_count += 1
            return rule_based_classify(audio)

    async def _publish_alert(self, alert_type: str, message: str):
        """Publish alert event to Redis for the alerting system."""
        try:
            await self.redis.publish("revi:alerts", json.dumps({
                "type": alert_type,
                "message": message,
                "worker": self.consumer_name,
                "timestamp": time.time(),
                "severity": "critical",
            }))
        except Exception:
            pass

    async def _recovery_loop(self):
        while self.is_running:
            try:
                await asyncio.sleep(30)
                for stream in PRIORITY_STREAMS:
                    result = await self.redis.xautoclaim(
                        name=stream,
                        groupname=settings.redis_consumer_group,
                        consumername=self.consumer_name,
                        min_idle_time=60000, start_id="0-0", count=10,
                    )
                    if result and len(result) > 1 and result[1]:
                        logger.info(f"Auto-claimed {len(result[1])} from '{stream}'")
                        for entry_id, fields in result[1]:
                            await self._process_single(entry_id, fields, stream)
            except asyncio.CancelledError:
                return
            except Exception as e:
                logger.error(f"Recovery error: {e}")

    async def _metrics_loop(self):
        """Periodically publish queue depths for autoscaler consumption."""
        while self.is_running:
            try:
                await asyncio.sleep(10)
                depths = {}
                for stream in PRIORITY_STREAMS:
                    depths[stream] = await self.redis.xlen(stream)
                await self.redis.set("revi:queue_depths", json.dumps(depths))
                await self.redis.set(f"revi:worker_stats:{self.consumer_name}", json.dumps({
                    "processed": self.processed_count,
                    "errors": self.error_count,
                    "fallbacks": self.fallback_count,
                    "ai_circuit_open": self._ai_circuit_open,
                    "timestamp": time.time(),
                }))
            except asyncio.CancelledError:
                return
            except Exception:
                pass

    async def stop(self):
        self.is_running = False
        if self.redis:
            await self.redis.close()
        logger.info(
            f"Consumer stopped. Processed: {self.processed_count}, "
            f"Errors: {self.error_count}, Fallbacks: {self.fallback_count}"
        )

    def get_stats(self) -> dict:
        return {
            "consumer_name": self.consumer_name,
            "is_running": self.is_running,
            "processed_count": self.processed_count,
            "error_count": self.error_count,
            "fallback_count": self.fallback_count,
            "ai_circuit_open": self._ai_circuit_open,
        }
