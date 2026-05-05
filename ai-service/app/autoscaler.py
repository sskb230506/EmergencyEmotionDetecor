"""
REVI — Auto-Scaler Service

Monitors Redis queue depths and dynamically scales AI worker containers.
Runs as a sidecar or separate container alongside the main services.

Scaling logic:
  - Check queue depths every POLL_INTERVAL seconds
  - If total_pending > SCALE_UP_THRESHOLD → add worker (up to MAX_WORKERS)
  - If total_pending < SCALE_DOWN_THRESHOLD for COOLDOWN_PERIOD → remove worker (down to MIN_WORKERS)
  - Critical queue gets 2x weight in depth calculation

Uses Docker API via unix socket to scale the ai-service container replicas.
"""

import asyncio
import json
import logging
import time
import os
from typing import Optional

import redis.asyncio as aioredis

logger = logging.getLogger("revi.autoscaler")
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)

# ─── Configuration ──────────────────────────────────────────────────
REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))
REDIS_PASSWORD = os.getenv("REDIS_PASSWORD", None)

POLL_INTERVAL = int(os.getenv("AUTOSCALER_POLL_INTERVAL", "10"))        # seconds
SCALE_UP_THRESHOLD = int(os.getenv("AUTOSCALER_SCALE_UP", "500"))       # pending chunks
SCALE_DOWN_THRESHOLD = int(os.getenv("AUTOSCALER_SCALE_DOWN", "50"))    # pending chunks
MIN_WORKERS = int(os.getenv("AUTOSCALER_MIN_WORKERS", "1"))
MAX_WORKERS = int(os.getenv("AUTOSCALER_MAX_WORKERS", "8"))
COOLDOWN_SECONDS = int(os.getenv("AUTOSCALER_COOLDOWN", "120"))         # seconds after scale event
DOCKER_COMPOSE_PROJECT = os.getenv("COMPOSE_PROJECT_NAME", "realtimeemergencyintelligence")
AI_SERVICE_NAME = os.getenv("AI_SERVICE_NAME", "ai-service")

PRIORITY_STREAMS = ["audio:critical", "audio:high", "audio:normal"]
CRITICAL_WEIGHT = 3  # Critical queue items count 3x in depth calculation


class AutoScaler:
    def __init__(self):
        self.redis: Optional[aioredis.Redis] = None
        self.current_workers = MIN_WORKERS
        self.last_scale_time = 0.0
        self.scale_history: list[dict] = []
        self.is_running = False

    async def connect(self):
        self.redis = aioredis.Redis(
            host=REDIS_HOST, port=REDIS_PORT,
            password=REDIS_PASSWORD, decode_responses=True,
        )
        logger.info("Autoscaler connected to Redis")

    async def get_queue_depths(self) -> dict:
        """Get current queue depths from Redis."""
        depths = {}
        for stream in PRIORITY_STREAMS:
            try:
                depths[stream] = await self.redis.xlen(stream)
            except Exception:
                depths[stream] = 0
        return depths

    def compute_weighted_depth(self, depths: dict) -> int:
        """Compute weighted total depth (critical queue counts more)."""
        critical = depths.get("audio:critical", 0) * CRITICAL_WEIGHT
        high = depths.get("audio:high", 0) * 2
        normal = depths.get("audio:normal", 0)
        return critical + high + normal

    async def get_worker_count(self) -> int:
        """Get current number of AI worker containers via docker CLI."""
        try:
            proc = await asyncio.create_subprocess_exec(
                "docker", "compose", "ps", "--format", "json", AI_SERVICE_NAME,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, _ = await proc.communicate()
            if proc.returncode != 0:
                return self.current_workers

            # Count running instances
            lines = stdout.decode().strip().split('\n')
            count = 0
            for line in lines:
                if line.strip():
                    try:
                        info = json.loads(line)
                        if info.get("State") == "running":
                            count += 1
                    except json.JSONDecodeError:
                        count += 1  # Fallback: assume each line is a running container
            return max(count, MIN_WORKERS)
        except Exception as e:
            logger.error(f"Failed to get worker count: {e}")
            return self.current_workers

    async def scale_workers(self, target: int):
        """Scale AI service replicas using docker compose."""
        target = max(MIN_WORKERS, min(MAX_WORKERS, target))
        if target == self.current_workers:
            return

        direction = "UP" if target > self.current_workers else "DOWN"
        logger.info(f"Scaling {direction}: {self.current_workers} → {target} workers")

        try:
            proc = await asyncio.create_subprocess_exec(
                "docker", "compose", "up", "-d", "--scale",
                f"{AI_SERVICE_NAME}={target}", "--no-recreate",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            _, stderr = await proc.communicate()

            if proc.returncode == 0:
                self.current_workers = target
                self.last_scale_time = time.time()
                event = {
                    "direction": direction,
                    "from": self.current_workers,
                    "to": target,
                    "timestamp": time.time(),
                }
                self.scale_history.append(event)
                if len(self.scale_history) > 100:
                    self.scale_history = self.scale_history[-100:]

                # Publish scaling event
                await self.redis.publish("revi:alerts", json.dumps({
                    "type": f"autoscale_{direction.lower()}",
                    "severity": "info",
                    "message": f"AI workers scaled {direction}: {event['from']} → {target}",
                    "metadata": event,
                }))
                logger.info(f"Scale {direction} complete: {target} workers running")
            else:
                logger.error(f"Scale failed: {stderr.decode()}")

        except Exception as e:
            logger.error(f"Scale command failed: {e}")

    async def evaluate(self):
        """Evaluate current load and decide whether to scale."""
        depths = await self.get_queue_depths()
        weighted = self.compute_weighted_depth(depths)
        now = time.time()

        # Cooldown check
        if now - self.last_scale_time < COOLDOWN_SECONDS:
            logger.debug(f"In cooldown, skipping (depth={weighted})")
            return

        # Publish metrics
        await self.redis.set("revi:autoscaler_state", json.dumps({
            "current_workers": self.current_workers,
            "weighted_depth": weighted,
            "depths": depths,
            "last_scale": self.last_scale_time,
            "timestamp": now,
        }))

        # Scale UP decision
        if weighted > SCALE_UP_THRESHOLD:
            # Calculate how many workers we need
            chunks_per_worker_per_sec = 2  # Conservative estimate
            needed = max(
                self.current_workers + 1,
                int(weighted / (chunks_per_worker_per_sec * POLL_INTERVAL)) + 1
            )
            target = min(needed, MAX_WORKERS)
            if target > self.current_workers:
                logger.warning(
                    f"Queue depth {weighted} > {SCALE_UP_THRESHOLD}. "
                    f"Scaling up to {target} workers."
                )
                await self.scale_workers(target)
                return

        # Scale DOWN decision
        if weighted < SCALE_DOWN_THRESHOLD and self.current_workers > MIN_WORKERS:
            target = max(self.current_workers - 1, MIN_WORKERS)
            logger.info(
                f"Queue depth {weighted} < {SCALE_DOWN_THRESHOLD}. "
                f"Scaling down to {target} workers."
            )
            await self.scale_workers(target)

    async def run(self):
        """Main autoscaler loop."""
        await self.connect()
        self.current_workers = await self.get_worker_count()
        self.is_running = True

        logger.info(
            f"Autoscaler started. Workers: {self.current_workers}, "
            f"Min: {MIN_WORKERS}, Max: {MAX_WORKERS}, "
            f"ScaleUp: {SCALE_UP_THRESHOLD}, ScaleDown: {SCALE_DOWN_THRESHOLD}"
        )

        while self.is_running:
            try:
                await self.evaluate()
            except Exception as e:
                logger.error(f"Evaluation error: {e}")
            await asyncio.sleep(POLL_INTERVAL)

    async def stop(self):
        self.is_running = False
        if self.redis:
            await self.redis.close()
        logger.info("Autoscaler stopped")


async def main():
    scaler = AutoScaler()
    try:
        await scaler.run()
    except KeyboardInterrupt:
        await scaler.stop()


if __name__ == "__main__":
    asyncio.run(main())
