"""
REVI AI Service — Health Endpoints
"""

from fastapi import APIRouter
from .inference import get_model
from .config import settings

router = APIRouter()


@router.get("/health")
async def liveness():
    return {"status": "ok", "service": "revi-ai-service"}


@router.get("/health/ready")
async def readiness():
    model = get_model()
    return {
        "status": "ok" if model.is_loaded else "degraded",
        "model_loaded": model.is_loaded,
        "model_name": settings.ai_model_name,
        "device": settings.ai_device,
    }


@router.get("/health/deep")
async def deep_health():
    model = get_model()
    import psutil, os
    proc = psutil.Process(os.getpid()) if "psutil" in dir() else None
    return {
        "status": "ok" if model.is_loaded else "degraded",
        "model_loaded": model.is_loaded,
        "model_name": settings.ai_model_name,
        "device": settings.ai_device,
    }
