export interface MicrophoneCaptureOptions {
  maxDurationSec?: number;
  signal?: AbortSignal;
}

export interface MicrophoneCaptureResult {
  file: File;
  duration: number;
}

export interface MicrophoneCaptureSession {
  stop(): void;
  cancel(): void;
  result: Promise<MicrophoneCaptureResult>;
}

const MIME_TYPE_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
] as const;

const MIN_DURATION_SEC = 0.001;

function monotonicNowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const message =
    typeof reason === "string" && reason.trim().length > 0
      ? reason
      : "Microphone capture cancelled";
  if (typeof DOMException !== "undefined") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function selectSupportedMimeType(): string {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return "";
  }
  for (const candidate of MIME_TYPE_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore invalid or unsupported candidate checks across browsers.
    }
  }
  return "";
}

function normalizeBlobMimeType(rawMimeType: string): string {
  const trimmed = rawMimeType.trim();
  if (!trimmed) {
    return "audio/webm";
  }
  return trimmed;
}

function resolveFileExtension(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  switch (base) {
    case "audio/mp4":
    case "audio/x-m4a":
    case "audio/aac":
      return "m4a";
    case "audio/ogg":
    case "audio/oga":
      return "ogg";
    case "audio/wav":
    case "audio/wave":
    case "audio/x-wav":
      return "wav";
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/webm":
    default:
      return "webm";
  }
}

function stopStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore track stop errors during cleanup.
    }
  }
}

function mapGetUserMediaError(err: unknown): Error {
  if (err instanceof Error) {
    return err;
  }
  return new Error(typeof err === "string" ? err : "Failed to access microphone");
}

export async function startMicrophoneCapture(
  options?: MicrophoneCaptureOptions
): Promise<MicrophoneCaptureSession> {
  const signal = options?.signal;
  const maxDurationSec = options?.maxDurationSec;

  if (signal?.aborted) {
    throw createAbortError(signal.reason);
  }

  if (
    maxDurationSec !== undefined &&
    (!Number.isFinite(maxDurationSec) || maxDurationSec <= 0)
  ) {
    throw new RangeError("maxDurationSec must be a positive finite number");
  }

  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    throw new Error("Microphone capture is not supported: navigator.mediaDevices.getUserMedia is unavailable");
  }

  if (typeof MediaRecorder === "undefined") {
    throw new Error("Microphone capture is not supported: MediaRecorder is unavailable");
  }

  let abortBeforeReadyReject: ((reason: Error) => void) | null = null;
  const onAbortDuringInit = () => {
    abortBeforeReadyReject?.(createAbortError(signal?.reason));
  };

  const abortDuringInitPromise = new Promise<never>((_, reject) => {
    abortBeforeReadyReject = reject;
    if (signal) {
      if (signal.aborted) {
        reject(createAbortError(signal.reason));
        return;
      }
      signal.addEventListener("abort", onAbortDuringInit, { once: true });
    }
  });

  // Prevent unhandled rejection if getUserMedia fails before race settles or wins cleanly.
  abortDuringInitPromise.catch(() => {});

  let stream: MediaStream | null = null;
  try {
    const rawStreamPromise = navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    // Ensure late resolution after abort cleans up tracks immediately and doesn't leak unhandled rejections.
    rawStreamPromise.then(
      (acquiredStream) => {
        if (signal?.aborted) {
          stopStreamTracks(acquiredStream);
        }
      },
      () => {}
    );

    stream = await Promise.race([rawStreamPromise, abortDuringInitPromise]);
  } catch (err) {
    stopStreamTracks(stream);
    throw signal?.aborted ? createAbortError(signal.reason) : mapGetUserMediaError(err);
  } finally {
    if (signal) {
      signal.removeEventListener("abort", onAbortDuringInit);
    }
    abortBeforeReadyReject = null;
  }

  if (signal?.aborted) {
    stopStreamTracks(stream);
    throw createAbortError(signal.reason);
  }

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0 || audioTracks.every((t) => t.readyState === "ended")) {
    stopStreamTracks(stream);
    throw new Error("Microphone device ended before recording could start");
  }

  const preferredMimeType = selectSupportedMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = preferredMimeType
      ? new MediaRecorder(stream, { mimeType: preferredMimeType })
      : new MediaRecorder(stream);
  } catch {
    try {
      recorder = new MediaRecorder(stream);
    } catch (fallbackErr) {
      stopStreamTracks(stream);
      throw fallbackErr instanceof Error
        ? fallbackErr
        : new Error("Failed to initialize MediaRecorder");
    }
  }

  const chunks: Blob[] = [];
  let startTimeMs = 0;
  let stopRequestedAtMs: number | null = null;
  let settled = false;
  let cancelled = false;
  let cancelError: Error | null = null;
  let recorderFailure: Error | null = null;
  let deviceEndedEarly = false;
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;

  let resolveResult!: (value: MicrophoneCaptureResult) => void;
  let rejectResult!: (reason: unknown) => void;

  const result = new Promise<MicrophoneCaptureResult>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  // Attach a no-op handler so callers who invoke cancel() before awaiting `result` don't trigger unhandledrejection,
  // while `await session.result` still receives the exact rejection.
  result.catch(() => {});

  const cleanupResources = () => {
    if (maxDurationTimer !== null) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    if (signal) {
      signal.removeEventListener("abort", onSessionAbort);
    }
    for (const track of audioTracks) {
      track.removeEventListener("ended", onTrackEnded);
    }
    stopStreamTracks(stream);
  };

  const settleReject = (err: Error) => {
    if (settled) {
      return;
    }
    settled = true;
    cleanupResources();
    rejectResult(err);
  };

  const settleResolve = (value: MicrophoneCaptureResult) => {
    if (settled) {
      return;
    }
    settled = true;
    cleanupResources();
    resolveResult(value);
  };

  const requestRecorderStop = () => {
    if (stopRequestedAtMs === null) {
      stopRequestedAtMs = monotonicNowMs();
    }
    if (recorder.state === "inactive") {
      return;
    }
    try {
      if (recorder.state === "recording" && typeof recorder.requestData === "function") {
        try {
          recorder.requestData();
        } catch {
          // Ignore requestData quirks across browsers; stop() still flushes final dataavailable.
        }
      }
      recorder.stop();
    } catch (err) {
      settleReject(
        err instanceof Error ? err : new Error("Failed to stop MediaRecorder")
      );
    }
  };

  const cancelInternal = (reason?: unknown) => {
    if (settled || cancelled) {
      return;
    }
    cancelled = true;
    cancelError = createAbortError(reason);

    if (recorder.state === "inactive") {
      settleReject(cancelError);
      return;
    }

    try {
      recorder.stop();
    } catch {
      // Fall through to immediate rejection if recorder cannot stop cleanly.
    }
    settleReject(cancelError);
  };

  const onSessionAbort = () => {
    cancelInternal(signal?.reason);
  };

  const onTrackEnded = () => {
    if (settled || cancelled) {
      return;
    }
    // Ignore track ended events caused by our own cleanup after stop was already initiated.
    if (stopRequestedAtMs !== null) {
      return;
    }
    const allEnded = audioTracks.every((t) => t.readyState === "ended");
    if (!allEnded) {
      return;
    }
    deviceEndedEarly = true;
    requestRecorderStop();
  };

  recorder.addEventListener("dataavailable", (event: BlobEvent) => {
    if (!cancelled && event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  });

  recorder.addEventListener("error", (event: Event) => {
    const errEvent = event as Event & { error?: DOMException | Error };
    recorderFailure =
      errEvent.error instanceof Error
        ? errEvent.error
        : new Error("MediaRecorder encountered an error during capture");
    if (recorder.state === "inactive") {
      settleReject(cancelled && cancelError ? cancelError : recorderFailure);
    } else {
      requestRecorderStop();
    }
  });

  recorder.addEventListener("stop", () => {
    if (settled) {
      return;
    }

    if (cancelled) {
      settleReject(cancelError ?? createAbortError());
      return;
    }

    if (recorderFailure) {
      settleReject(recorderFailure);
      return;
    }

    const endMs = monotonicNowMs();
    const elapsedSec = Math.max((endMs - startTimeMs) / 1000, MIN_DURATION_SEC);
    const boundedDuration =
      maxDurationSec !== undefined
        ? Math.min(elapsedSec, maxDurationSec)
        : elapsedSec;
    const duration = Math.max(
      Number(boundedDuration.toFixed(6)),
      MIN_DURATION_SEC
    );

    const totalBytes = chunks.reduce((sum, part) => sum + part.size, 0);
    if (totalBytes <= 0) {
      settleReject(
        new Error(
          deviceEndedEarly
            ? "Microphone disconnected before any audio was captured"
            : "Empty recording: no audio data was captured"
        )
      );
      return;
    }

    const effectiveMimeType = normalizeBlobMimeType(
      recorder.mimeType || chunks[0]?.type || preferredMimeType
    );
    const blob = new Blob(chunks, { type: effectiveMimeType });
    if (blob.size <= 0) {
      settleReject(new Error("Empty recording: generated audio Blob has zero bytes"));
      return;
    }

    const ext = resolveFileExtension(effectiveMimeType);
    const fileName = `microphone-${Date.now()}.${ext}`;
    const file = new File([blob], fileName, {
      type: effectiveMimeType,
      lastModified: Date.now(),
    });

    settleResolve({ file, duration });
  });

  for (const track of audioTracks) {
    track.addEventListener("ended", onTrackEnded);
  }

  if (signal) {
    if (signal.aborted) {
      cleanupResources();
      throw createAbortError(signal.reason);
    }
    signal.addEventListener("abort", onSessionAbort, { once: true });
  }

  try {
    startTimeMs = monotonicNowMs();
    recorder.start();
  } catch (err) {
    cleanupResources();
    throw err instanceof Error
      ? err
      : new Error("Failed to start MediaRecorder");
  }

  // Re-check abort & track liveness right after start() to eliminate race windows.
  if (signal?.aborted) {
    cancelInternal(signal.reason);
    throw createAbortError(signal.reason);
  }

  if (audioTracks.every((t) => t.readyState === "ended")) {
    deviceEndedEarly = true;
    requestRecorderStop();
  } else if (maxDurationSec !== undefined) {
    const timeoutMs = Math.max(1, Math.round(maxDurationSec * 1000));
    maxDurationTimer = setTimeout(() => {
      maxDurationTimer = null;
      if (!settled && !cancelled) {
        requestRecorderStop();
      }
    }, timeoutMs);
  }

  return {
    stop(): void {
      if (settled || cancelled) {
        return;
      }
      requestRecorderStop();
    },
    cancel(): void {
      cancelInternal("Microphone capture cancelled");
    },
    result,
  };
}
