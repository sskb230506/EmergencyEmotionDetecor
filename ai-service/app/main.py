"""
REVI AI Service — FastAPI Application

Entry point for the AI inference microservice.
- Loads the Wav2Vec2 emotion model on startup
- Starts the Redis Stream consumer in the background
- Exposes health endpoints and a direct inference API
"""

import asyncio
import logging
from contextlib import asynccontextmanager

import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .config import settings
from .inference import load_model, get_model
from .redis_consumer import RedisStreamConsumer
from .audio_utils import preprocess_audio
from .severity import compute_severity
from .health import router as health_router

# ─── Logging ────────────────────────────────────────────────────────
logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)
logger = logging.getLogger("revi.main")

# ─── Consumer Instance ──────────────────────────────────────────────
consumer = RedisStreamConsumer()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown lifecycle."""
    # Startup
    logger.info("REVI AI Service starting…")
    load_model()
    consumer_task = asyncio.create_task(consumer.start())
    logger.info("AI Service ready")
    yield
    # Shutdown
    logger.info("AI Service shutting down…")
    await consumer.stop()
    consumer_task.cancel()
    try:
        await consumer_task
    except asyncio.CancelledError:
        pass


app = FastAPI(
    title="REVI AI Service",
    description="Real-time voice emotion classification for emergency response",
    version="1.0.0",
    lifespan=lifespan,
)

app.include_router(health_router)


# ─── Direct Inference API ───────────────────────────────────────────
class InferenceRequest(BaseModel):
    audio_data: str  # Base64-encoded audio
    call_id: str = "direct"


class InferenceResponse(BaseModel):
    emotion: str
    confidence: float
    severity: float
    severity_level: str
    probabilities: dict
    inference_time_ms: float


@app.post("/predict", response_model=InferenceResponse)
async def predict_emotion(req: InferenceRequest):
    """Direct inference endpoint (for testing / fallback)."""
    try:
        audio = preprocess_audio(req.audio_data)
        if audio is None:
            raise HTTPException(400, "Audio is silent or invalid")

        model = get_model()
        result = model.predict(audio)
        sev = compute_severity(result["emotion"], result["confidence"], req.call_id)

        return InferenceResponse(
            emotion=result["emotion"],
            confidence=result["confidence"],
            severity=sev["severity"],
            severity_level=sev["severity_level"],
            probabilities=result["probabilities"],
            inference_time_ms=result["inference_time_ms"],
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Prediction error: {e}")
        raise HTTPException(500, f"Inference failed: {str(e)}")


@app.get("/consumer/stats")
async def consumer_stats():
    """Get consumer statistics."""
    return consumer.get_stats()


# ─── Init module ────────────────────────────────────────────────────
# Create __init__.py for the app package
