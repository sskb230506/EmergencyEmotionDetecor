"""
REVI AI Service — Rule-Based Fallback Classifier

Deterministic classifier using audio signal features when the
Wav2Vec2 AI model is unavailable (crash, OOM, loading, etc).

Uses a decision tree over:
  - RMS energy (volume level)
  - Zero-crossing rate (speech vs noise/shouting)
  - Spectral centroid (brightness — correlates with arousal)
  - Speech rate proxy (via short-time energy variance)
  - Spectral rolloff (harsh sounds → abusive)

This is NOT a replacement for the AI model. It provides degraded-but-functional
classification so that emergency calls are never dropped.
"""

import logging
import time
import numpy as np
from typing import Optional

logger = logging.getLogger("revi.rule_based")

EMOTION_LABELS = ["normal", "stress", "panic", "drunk", "abusive"]


def _spectral_centroid(audio: np.ndarray, sr: int = 16000) -> float:
    """Compute spectral centroid (brightness indicator)."""
    try:
        fft = np.abs(np.fft.rfft(audio))
        freqs = np.fft.rfftfreq(len(audio), d=1.0 / sr)
        if fft.sum() == 0:
            return 0.0
        return float(np.sum(freqs * fft) / np.sum(fft))
    except Exception:
        return 0.0


def _spectral_rolloff(audio: np.ndarray, sr: int = 16000, pct: float = 0.85) -> float:
    """Frequency below which pct% of spectral energy is concentrated."""
    try:
        fft = np.abs(np.fft.rfft(audio)) ** 2
        cumsum = np.cumsum(fft)
        total = cumsum[-1]
        if total == 0:
            return 0.0
        freqs = np.fft.rfftfreq(len(audio), d=1.0 / sr)
        idx = np.searchsorted(cumsum, pct * total)
        return float(freqs[min(idx, len(freqs) - 1)])
    except Exception:
        return 0.0


def _short_time_energy_variance(audio: np.ndarray, frame_len: int = 1600) -> float:
    """Variance of short-time energy — proxy for speech rate/irregularity."""
    try:
        n_frames = len(audio) // frame_len
        if n_frames < 2:
            return 0.0
        energies = []
        for i in range(n_frames):
            frame = audio[i * frame_len : (i + 1) * frame_len]
            energies.append(float(np.sum(frame ** 2)))
        return float(np.var(energies))
    except Exception:
        return 0.0


def rule_based_classify(audio: np.ndarray, sr: int = 16000) -> dict:
    """
    Classify emotion using hand-crafted audio feature rules.

    Returns same format as VoiceEmotionModel.predict() for drop-in compatibility.
    """
    start = time.time()

    # ─── Extract features ───────────────────────────────────────────
    rms = float(np.sqrt(np.mean(audio ** 2)))
    zcr = float(np.mean(np.abs(np.diff(np.sign(audio)))) / 2)
    max_amp = float(np.max(np.abs(audio)))
    centroid = _spectral_centroid(audio, sr)
    rolloff = _spectral_rolloff(audio, sr)
    ste_var = _short_time_energy_variance(audio)

    # ─── Decision rules ─────────────────────────────────────────────
    scores = np.zeros(5, dtype=np.float64)  # [normal, stress, panic, drunk, abusive]

    # --- Panic indicators ---
    # Very high energy + high amplitude + high spectral centroid = screaming
    if rms > 0.35 and max_amp > 0.85 and centroid > 2500:
        scores[2] += 4.0  # panic
    elif rms > 0.25 and max_amp > 0.7:
        scores[2] += 2.5  # probable panic
    if ste_var > 0.1 and rms > 0.2:
        scores[2] += 1.5  # erratic energy = distress

    # --- Abusive indicators ---
    # High ZCR + high rolloff = harsh, aggressive speech
    if zcr > 0.18 and rolloff > 4000:
        scores[4] += 3.5  # abusive
    elif zcr > 0.14 and rms > 0.2:
        scores[4] += 2.0  # raised voice
    if centroid > 3000 and rms > 0.15:
        scores[4] += 1.0  # bright + loud = shouting

    # --- Stress indicators ---
    # Moderate energy + moderate ZCR + elevated centroid
    if 0.1 < rms < 0.3 and 0.08 < zcr < 0.16:
        scores[1] += 2.5  # stress
    if ste_var > 0.05 and rms < 0.25:
        scores[1] += 1.5  # variable energy = nervousness
    if centroid > 1800 and rms > 0.08:
        scores[1] += 1.0

    # --- Drunk/intoxicated indicators ---
    # Low energy, low ZCR, low variance (slow, slurred speech)
    if rms < 0.08 and zcr < 0.06:
        scores[3] += 3.0  # drunk
    elif rms < 0.12 and zcr < 0.08 and ste_var < 0.01:
        scores[3] += 2.0  # slurred
    if centroid < 1200 and rms < 0.1:
        scores[3] += 1.5  # muffled/mumbling

    # --- Normal baseline ---
    # Moderate everything, low variance
    scores[0] += 2.0  # always some base normal probability
    if 0.05 < rms < 0.15 and 0.05 < zcr < 0.12:
        scores[0] += 2.5
    if ste_var < 0.02:
        scores[0] += 1.0

    # ─── Normalize to probabilities ─────────────────────────────────
    total = scores.sum()
    if total == 0:
        probs = np.array([0.6, 0.1, 0.1, 0.1, 0.1])
    else:
        probs = scores / total

    pred_idx = int(np.argmax(probs))
    emotion = EMOTION_LABELS[pred_idx]
    confidence = float(probs[pred_idx])

    inference_time = (time.time() - start) * 1000

    logger.debug(
        f"Rule-based: emotion={emotion} conf={confidence:.3f} "
        f"rms={rms:.3f} zcr={zcr:.3f} centroid={centroid:.0f} "
        f"rolloff={rolloff:.0f} ste_var={ste_var:.4f}"
    )

    return {
        "emotion": emotion,
        "confidence": round(confidence, 4),
        "probabilities": {
            label: round(float(probs[i]), 4)
            for i, label in enumerate(EMOTION_LABELS)
        },
        "inference_time_ms": round(inference_time, 2),
        "model_version": "rule-based-v1",
        "is_fallback": True,
    }
