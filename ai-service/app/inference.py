
import logging
import time
from typing import Optional
import numpy as np
from .config import settings

logger = logging.getLogger("revi.inference")
EMOTION_LABELS = settings.emotion_labels
NUM_CLASSES = len(EMOTION_LABELS)

class VoiceEmotionModel:
    def __init__(self):
        self.is_loaded = False

    def load(self):
        self.is_loaded = True

    def predict(self, audio: np.ndarray) -> dict:
        return self._mock_predict(audio)

    def _mock_predict(self, audio: np.ndarray) -> dict:
        start = time.time()
        rms = float(np.sqrt(np.mean(audio ** 2))) if len(audio) > 0 else 0
        zcr = float(np.mean(np.abs(np.diff(np.sign(audio)))) / 2) if len(audio) > 0 else 0
        max_amp = float(np.max(np.abs(audio))) if len(audio) > 0 else 0

        probs = np.array([0.5, 0.15, 0.1, 0.1, 0.15])
        if rms > 0.3:
            probs[2] += 0.3
            probs[1] += 0.2
        if zcr > 0.15:
            probs[4] += 0.2
            probs[1] += 0.15
        if rms < 0.05 and zcr < 0.05:
            probs[3] += 0.25
        if max_amp > 0.8:
            probs[2] += 0.15

        probs = probs / probs.sum()
        pred_idx = int(np.argmax(probs))
        emotion = EMOTION_LABELS[pred_idx]
        confidence = float(probs[pred_idx])
        inference_time = (time.time() - start) * 1000

        return {
            "emotion": emotion,
            "confidence": round(confidence, 4),
            "probabilities": {label: round(float(probs[i]), 4) for i, label in enumerate(EMOTION_LABELS)},
            "inference_time_ms": round(inference_time, 2),
        }

    def batch_predict(self, audio_chunks: list[np.ndarray]) -> list[dict]:
        return [self._mock_predict(chunk) for chunk in audio_chunks]

_model: Optional[VoiceEmotionModel] = None

def get_model() -> VoiceEmotionModel:
    global _model
    if _model is None:
        _model = VoiceEmotionModel()
    return _model

def load_model():
    model = get_model()
    model.load()
    return model

