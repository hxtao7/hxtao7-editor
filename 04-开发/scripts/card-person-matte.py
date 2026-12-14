import argparse
import os
import re
import subprocess
import sys

if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW"):
    SUBPROCESS_FLAGS = subprocess.CREATE_NO_WINDOW
else:
    SUBPROCESS_FLAGS = 0


def configure_stdio() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")


def build_scale_filter(max_long_edge: int) -> str:
    return (
        f"scale='if(gte(iw,ih),trunc(min(iw,{max_long_edge})/2)*2,-2)'"
        f":'if(gte(iw,ih),-2,trunc(min(ih,{max_long_edge})/2)*2)',setsar=1"
    )


def probe_stream_info(
    ffmpeg_bin: str,
    input_path: str,
    scale_filter: str,
) -> tuple[int, int, float]:
    """Probe post-rotation scaled dimensions via 1-frame PPM and FPS from ffmpeg stderr."""
    ppm_cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-v",
        "error",
        "-i",
        input_path,
        "-vf",
        scale_filter,
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "ppm",
        "-",
    ]
    proc = subprocess.run(
        ppm_cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=SUBPROCESS_FLAGS,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout.startswith(b"P6"):
        raise RuntimeError("FFMPEG_PROBE_FAILED")

    header_match = re.match(rb"P6\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+\d+\s", proc.stdout)
    if not header_match:
        raise RuntimeError("FFMPEG_PROBE_FAILED")

    width = int(header_match.group(1))
    height = int(header_match.group(2))
    if width <= 0 or height <= 0 or width % 2 != 0 or height % 2 != 0:
        raise RuntimeError("INVALID_VIDEO_DIMENSIONS")

    info_cmd = [ffmpeg_bin, "-hide_banner", "-i", input_path]
    info_proc = subprocess.run(
        info_cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=SUBPROCESS_FLAGS,
        check=False,
    )
    stderr_text = info_proc.stderr.decode("utf-8", errors="replace")
    fps_match = re.search(r"(\d+(?:\.\d+)?)\s*fps\b", stderr_text)
    fps = 30.0
    if fps_match:
        parsed_fps = float(fps_match.group(1))
        if 1.0 <= parsed_fps <= 60.0:
            fps = parsed_fps

    return width, height, fps


def terminate_process(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=2)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def main() -> int:
    configure_stdio()

    parser = argparse.ArgumentParser(description="Local RVM person matting to WebM alpha")
    parser.add_argument("--input", required=True, help="Input video file path")
    parser.add_argument("--output", required=True, help="Output WebM file path")
    parser.add_argument("--model", required=True, help="Path to rvm_mobilenetv3_fp32.onnx")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="FFmpeg executable path")
    parser.add_argument("--max-seconds", type=float, default=4.8, help="Max duration in seconds")
    parser.add_argument("--start", type=float, default=0.0, help="Start in source media seconds")
    parser.add_argument("--max-long-edge", type=int, default=640, help="Max long edge in pixels")
    args = parser.parse_args()

    if not args.model or not os.path.isfile(args.model):
        sys.stderr.write("MODEL_NOT_READY\n")
        return 2

    if not args.input or not os.path.isfile(args.input):
        sys.stderr.write("INPUT_NOT_FOUND\n")
        return 3

    try:
        import numpy as np
        import onnxruntime as ort
    except Exception as exc:
        sys.stderr.write(f"MISSING_DEPENDENCY:{type(exc).__name__}\n")
        return 6

    max_seconds = max(0.1, min(float(args.max_seconds), 30.0))
    max_long_edge = max(64, min(int(args.max_long_edge), 1920))
    scale_filter = build_scale_filter(max_long_edge)

    try:
        width, height, fps = probe_stream_info(args.ffmpeg, args.input, scale_filter)
    except FileNotFoundError:
        sys.stderr.write("FFMPEG_NOT_FOUND\n")
        return 4
    except Exception as exc:
        sys.stderr.write(f"FFMPEG_PROBE_FAILED:{exc}\n")
        return 5

    try:
        sess_opts = ort.SessionOptions()
        sess_opts.log_severity_level = 3
        session = ort.InferenceSession(
            args.model,
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )
    except Exception as exc:
        sys.stderr.write(f"MODEL_LOAD_FAILED:{type(exc).__name__}\n")
        return 7

    output_dir = os.path.dirname(os.path.abspath(args.output))
    if output_dir:
        os.makedirs(output_dir, exist_ok=True)

    decode_cmd = [
        args.ffmpeg,
        "-hide_banner",
        "-v",
        "error",
        "-ss",
        f"{max(0.0, args.start):.6f}",
        "-i",
        args.input,
        "-t",
        f"{max_seconds:.6f}",
        "-vf",
        scale_filter,
        "-an",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]

    encode_cmd = [
        args.ffmpeg,
        "-hide_banner",
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{width}x{height}",
        "-r",
        f"{fps:.3f}",
        "-i",
        "-",
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-auto-alt-ref",
        "0",
        "-crf",
        "30",
        "-b:v",
        "0",
        "-deadline",
        "good",
        "-cpu-used",
        "4",
        "-f",
        "webm",
        args.output,
    ]

    decoder: subprocess.Popen | None = None
    encoder: subprocess.Popen | None = None
    frame_size = width * height * 3

    try:
        decoder = subprocess.Popen(
            decode_cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=SUBPROCESS_FLAGS,
        )
        encoder = subprocess.Popen(
            encode_cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=SUBPROCESS_FLAGS,
        )

        rec = [np.zeros((1, 1, 1, 1), dtype=np.float32) for _ in range(4)]
        downsample_ratio = np.array([1.0], dtype=np.float32)
        frames_processed = 0

        assert decoder.stdout is not None
        assert encoder.stdin is not None

        while True:
            raw = decoder.stdout.read(frame_size)
            if not raw or len(raw) < frame_size:
                break

            rgb = np.frombuffer(raw, dtype=np.uint8).reshape((height, width, 3))
            src = rgb.transpose(2, 0, 1).astype(np.float32) * (1.0 / 255.0)
            src = np.expand_dims(src, axis=0)

            fgr, pha, *rec = session.run(
                None,
                {
                    "src": src,
                    "r1i": rec[0],
                    "r2i": rec[1],
                    "r3i": rec[2],
                    "r4i": rec[3],
                    "downsample_ratio": downsample_ratio,
                },
            )

            fgr_u8 = np.clip(fgr[0].transpose(1, 2, 0) * 255.0, 0.0, 255.0).astype(np.uint8)
            pha_u8 = np.clip(pha[0, 0] * 255.0, 0.0, 255.0).astype(np.uint8)
            rgba = np.dstack((fgr_u8, pha_u8))
            encoder.stdin.write(np.ascontiguousarray(rgba).tobytes())
            frames_processed += 1

        decoder.stdout.close()
        encoder.stdin.close()

        decode_rc = decoder.wait()
        encode_rc = encoder.wait()

        if frames_processed == 0 or decode_rc != 0:
            err_msg = ""
            if decoder.stderr:
                err_msg = decoder.stderr.read().decode("utf-8", errors="replace").strip()
            sys.stderr.write(f"FFMPEG_DECODE_FAILED:{err_msg[:200]}\n")
            return 8

        if encode_rc != 0 or not os.path.isfile(args.output) or os.path.getsize(args.output) == 0:
            err_msg = ""
            if encoder.stderr:
                err_msg = encoder.stderr.read().decode("utf-8", errors="replace").strip()
            sys.stderr.write(f"FFMPEG_ENCODE_FAILED:{err_msg[:200]}\n")
            return 9

        return 0
    except BrokenPipeError:
        sys.stderr.write("FFMPEG_PIPE_BROKEN\n")
        return 9
    except Exception as exc:
        sys.stderr.write(f"MATTE_FAILED:{type(exc).__name__}\n")
        return 10
    finally:
        terminate_process(decoder)
        terminate_process(encoder)


if __name__ == "__main__":
    raise SystemExit(main())
