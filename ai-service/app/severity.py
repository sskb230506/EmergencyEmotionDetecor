"""
REVI AI Service — Severity Scoring

Computes severity scores from emotion classifications
and maintains per-call temporal aggregation.
"""

import logging
from collections import defaultdict
from typing import Optional

from .config import settings

logger = logging.getLogger("revi.severity")

# ─── Severity Weights ──────────────────────────────────────────────
SEVERITY_MAP = {
    "normal": 0,
    "stress": 3,
    "panic": 8,
    "drunk": 5,
    "abusive": 7,
}

# Consecutive detection thresholds for escalation
ESCALATION_THRESHOLDS = {
    "normal": 999,   # Never escalate
    "stress": 3,     # 3 consecutive chunks
    "panic": 1,      # Immediate
    "drunk": 2,      # 2 consecutive chunks
    "abusive": 1,    # Immediate
}

# ─── Per-call State (in-memory rolling window) ─────────────────────
# Maps call_id → list of recent emotion predictions
_call_history: dict[str, list[dict]] = defaultdict(list)
MAX_HISTORY = 20  # Keep last 20 chunks per call


def compute_severity(
    emotion: str,
    confidence: float,
    call_id: Optional[str] = None,
) -> dict:
    """
    Compute the severity score for a classification result.

    The severity considers:
      1. Base severity of the detected emotion
      2. Confidence weighting
      3. Temporal context (consecutive detections for the same call)

    Args:
        emotion: Detected emotion label
        confidence: Model confidence (0-1)
        call_id: Optional call ID for temporal aggregation

    Returns:
        {
            "severity": float (0-10),
            "should_escalate": bool,
            "consecutive_count": int,
            "severity_level": str  ("low", "medium", "high", "critical")
        }
    """
    base_severity = SEVERITY_MAP.get(emotion, 0)

    # Weight by confidence (low confidence reduces severity)
    weighted_severity = base_severity * min(confidence * 1.2, 1.0)

    # Temporal aggregation
    consecutive = 1
    if call_id:
        _call_history[call_id].append({
            "emotion": emotion,
            "confidence": confidence,
        })

        # Trim history
        if len(_call_history[call_id]) > MAX_HISTORY:
            _call_history[call_id] = _call_history[call_id][-MAX_HISTORY:]

        # Count consecutive occurrences of this emotion
        history = _call_history[call_id]
        consecutive = 0
        for entry in reversed(history):
            if entry["emotion"] == emotion:
                consecutive += 1
            else:
                break

        # Boost severity for consecutive detections
        if consecutive >= 2:
            weighted_severity = min(weighted_severity * (1 + 0.1 * consecutive), 10.0)

    # Determine escalation
    threshold = ESCALATION_THRESHOLDS.get(emotion, 999)
    should_escalate = consecutive >= threshold

    # Severity level
    if weighted_severity >= 7:
        severity_level = "critical"
    elif weighted_severity >= 5:
        severity_level = "high"
    elif weighted_severity >= 3:
        severity_level = "medium"
    else:
        severity_level = "low"

    return {
        "severity": round(weighted_severity, 2),
        "should_escalate": should_escalate,
        "consecutive_count": consecutive,
        "severity_level": severity_level,
    }


def cleanup_call(call_id: str):
    """Remove history for a completed call."""
    _call_history.pop(call_id, None)


def get_call_stats(call_id: str) -> dict:
    """Get aggregated statistics for a call."""
    history = _call_history.get(call_id, [])
    if not history:
        return {"chunks": 0}

    emotion_counts = defaultdict(int)
    total_confidence = 0.0

    for entry in history:
        emotion_counts[entry["emotion"]] += 1
        total_confidence += entry["confidence"]

    dominant = max(emotion_counts, key=emotion_counts.get) if emotion_counts else "unknown"

    return {
        "chunks": len(history),
        "dominant_emotion": dominant,
        "emotion_counts": dict(emotion_counts),
        "avg_confidence": round(total_confidence / len(history), 4),
    }
