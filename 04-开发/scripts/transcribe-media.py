import argparse
import json
import logging
import os
import sys

import av
import numpy as np
from faster_whisper import WhisperModel


def configure_stdio_and_logging() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")
    logging.getLogger("faster_whisper").setLevel(logging.ERROR)
    try:
        av.logging.set_level(av.logging.FATAL)
    except Exception:
        pass


def is_model_ready(model_dir: str) -> bool:
    if not model_dir or not os.path.isdir(model_dir):
        return False
    return os.path.isfile(os.path.join(model_dir, "model.bin"))


def load_audio_with_pyav(input_path: str, target_rate: int = 16000) -> np.ndarray:
    chunks: list[np.ndarray] = []
    with av.open(input_path) as container:
        if not container.streams.audio:
            raise ValueError("NO_AUDIO_STREAM")
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=target_rate)

        for frame in container.decode(stream):
            resampled = resampler.resample(frame)
            if resampled is None:
                continue
            frames = resampled if isinstance(resampled, list) else [resampled]
            for rf in frames:
                arr = rf.to_ndarray()
                chunks.append(arr.reshape(-1).astype(np.float32, copy=False))

        flushed = resampler.resample(None)
        if flushed is not None:
            frames = flushed if isinstance(flushed, list) else [flushed]
            for rf in frames:
                arr = rf.to_ndarray()
                chunks.append(arr.reshape(-1).astype(np.float32, copy=False))

    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks)


def main() -> int:
    configure_stdio_and_logging()

    parser = argparse.ArgumentParser(description="Local offline media transcription")
    parser.add_argument("--input", required=True, help="Input media file path")
    parser.add_argument("--model", required=True, help="Local CTranslate2 Whisper model directory")
    args = parser.parse_args()

    if not is_model_ready(args.model):
        sys.stderr.write("MODEL_NOT_READY\n")
        return 2

    if not args.input or not os.path.isfile(args.input):
        sys.stderr.write("INPUT_NOT_FOUND\n")
        return 3

    try:
        audio = load_audio_with_pyav(args.input, target_rate=16000)
    except ValueError as exc:
        if str(exc) == "NO_AUDIO_STREAM":
            sys.stderr.write("NO_AUDIO_STREAM\n")
            return 4
        sys.stderr.write("AUDIO_DECODE_FAILED\n")
        return 5
    except Exception as exc:
        sys.stderr.write(f"AUDIO_DECODE_FAILED:{type(exc).__name__}\n")
        return 5

    if audio.size == 0:
        payload = {
            "language": "",
            "duration": 0.0,
            "text": "",
            "segments": [],
        }
        sys.stdout.write(json.dumps(payload, ensure_ascii=False))
        return 0

    try:
        model = WhisperModel(
            args.model,
            device="cpu",
            compute_type="int8",
            local_files_only=True,
        )
        segments_iter, info = model.transcribe(audio, word_timestamps=True)
        segments = []
        for seg in segments_iter:
            text = (seg.text or "").strip()
            if not text:
                continue
            start = max(0.0, round(float(seg.start), 2))
            end = max(start, round(float(seg.end), 2))
            segments.append({
                "start": start,
                "end": end,
                "text": text,
                "words": [
                    {"text": item.word, "start": round(float(item.start), 2), "end": round(float(item.end), 2)}
                    for item in (seg.words or [])
                ],
            })

        payload = {
            "language": str(getattr(info, "language", "") or ""),
            "duration": round(float(getattr(info, "duration", 0.0) or 0.0), 2),
            "text": "\n".join(s["text"] for s in segments),
            "segments": segments,
        }
        sys.stdout.write(json.dumps(payload, ensure_ascii=False))
        return 0
    except Exception as exc:
        sys.stderr.write(f"TRANSCRIPTION_FAILED:{type(exc).__name__}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
