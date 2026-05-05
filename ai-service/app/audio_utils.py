"""
REVI AI Service — Audio Utilities

Functions for decoding, resampling, and preprocessing audio
chunks received from the WebSocket gateway via Redis.
"""

import base64
import io
import logging
import numpy as np

logger = logging.getLogger("revi.audio_utils")

TARGET_SAMPLE_RATE = 16000  # Wav2Vec2 requirement


def decode_audio_chunk(audio_base64: str) -> tuple[np.ndarray, int]:
    """
    Decode a base64-encoded audio chunk to a numpy array.

    Supports:
      - Raw PCM float32 (assumed 16kHz mono)
      - WAV format
      - WebM/Opus (via soundfile)

    Returns:
        (audio_array, sample_rate)
    """
    try:
        audio_bytes = base64.b64decode(audio_base64)
    except Exception as e:
        logger.error(f"Base64 decode failed: {e}")
        raise ValueError("Invalid base64 audio data")

    # Try WAV/FLAC/OGG via soundfile
    try:
        import soundfile as sf
        audio_data, sr = sf.read(io.BytesIO(audio_bytes), dtype="float32")

        # Convert stereo to mono
        if audio_data.ndim > 1:
            audio_data = audio_data.mean(axis=1)

        return audio_data, sr
    except Exception:
        pass

    # Fallback: treat as raw PCM float32 @ 16kHz
    try:
        audio_data = np.frombuffer(audio_bytes, dtype=np.float32)
        return audio_data, TARGET_SAMPLE_RATE
    except Exception:
        pass

    # Last resort: treat as raw PCM int16 @ 16kHz
    try:
        audio_data = np.frombuffer(audio_bytes, dtype=np.int16).astype(np.float32)
        audio_data /= 32768.0  # Normalize to [-1, 1]
        return audio_data, TARGET_SAMPLE_RATE
    except Exception as e:
        logger.error(f"Failed to decode audio: {e}")
        raise ValueError("Unsupported audio format")


def resample_audio(audio: np.ndarray, orig_sr: int, target_sr: int = TARGET_SAMPLE_RATE) -> np.ndarray:
    """
    Resample audio to the target sample rate using librosa.
    """
    if orig_sr == target_sr:
        return audio

    try:
        import librosa
        resampled = librosa.resample(audio, orig_sr=orig_sr, target_sr=target_sr)
        return resampled
    except Exception as e:
        logger.error(f"Resampling failed: {e}")
        # Fallback: simple linear interpolation
        ratio = target_sr / orig_sr
        new_length = int(len(audio) * ratio)
        indices = np.linspace(0, len(audio) - 1, new_length)
        return np.interp(indices, np.arange(len(audio)), audio).astype(np.float32)


def normalize_audio(audio: np.ndarray) -> np.ndarray:
    """
    Normalize audio amplitude to [-1, 1] range.
    """
    max_val = np.abs(audio).max()
    if max_val > 0:
        audio = audio / max_val
    return audio


def is_silent(audio: np.ndarray, threshold: float = 0.01) -> bool:
    """
    Check if the audio chunk is essentially silent.
    """
    rms = np.sqrt(np.mean(audio ** 2))
    return rms < threshold


def preprocess_audio(audio_base64: str) -> np.ndarray | None:
    """
    Full preprocessing pipeline:
      1. Decode from base64
      2. Resample to 16kHz
      3. Normalize
      4. Silence detection

    Returns:
        Preprocessed numpy array or None if silent.
    """
    audio, sr = decode_audio_chunk(audio_base64)
    audio = resample_audio(audio, sr, TARGET_SAMPLE_RATE)
    audio = normalize_audio(audio)

    if is_silent(audio):
        logger.debug("Silent chunk detected, skipping")
        return None

    return audio
