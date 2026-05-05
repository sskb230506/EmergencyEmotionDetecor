"""
REVI AI Service — Configuration

Centralized settings loaded from environment variables.
"""

from pydantic_settings import BaseSettings
from typing import Optional


class Settings(BaseSettings):
    """Application settings with env var support."""

    # Service
    ai_service_port: int = 8000
    log_level: str = "info"

    # Model
    ai_model_name: str = "facebook/wav2vec2-base"
    ai_use_onnx: bool = False
    ai_device: str = "cpu"  # "cpu" or "cuda"
    ai_batch_size: int = 4
    ai_confidence_threshold: float = 0.4

    # Redis
    redis_host: str = "localhost"
    redis_port: int = 6379
    redis_password: Optional[str] = None
    redis_audio_stream: str = "audio_chunks"
    redis_results_stream: str = "classification_results"
    redis_consumer_group: str = "ai_workers"
    redis_stream_maxlen: int = 50000

    # Emotion labels
    emotion_labels: list[str] = [
        "normal", "stress", "panic", "drunk", "abusive"
    ]

    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
