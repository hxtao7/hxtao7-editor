import { useCallback, useEffect, useRef, useState } from 'react';
import { startMicrophoneCapture, type MicrophoneCaptureSession, type MicrophoneCaptureResult } from '../engine/microphoneCapture';

type Phase = 'idle' | 'requesting' | 'recording' | 'saving';

export function useMicrophoneRecording() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [label, setLabel] = useState('');
  const current = useRef<{controller: AbortController; session?: MicrophoneCaptureSession} | null>(null);

  const cancel = useCallback(() => {
    const task = current.current;
    current.current = null;
    task?.controller.abort();
    setPhase('idle');
  }, []);

  useEffect(() => () => { current.current?.controller.abort(); current.current = null; }, []);

  async function start(
    targetLabel: string,
    save: (recording: MicrophoneCaptureResult, signal: AbortSignal) => Promise<void>,
    onError: (message: string) => void,
    maxDurationSec = 300,
  ) {
    if (current.current) return;
    const task: {controller: AbortController; session?: MicrophoneCaptureSession} = {controller:new AbortController()};
    current.current = task;
    const {signal} = task.controller;
    setLabel(targetLabel);
    setPhase('requesting');
    try {
      const session = await startMicrophoneCapture({ maxDurationSec, signal });
      task.session = session;
      if (signal.aborted) { void session.result.catch(() => {}); session.cancel(); return; }
      setPhase('recording');
      const result = await session.result;
      if (signal.aborted) return;
      setPhase('saving');
      await save(result, signal);
    } catch (error) {
      if (!signal.aborted) {
        const name = error instanceof Error ? error.name : '';
        const message = name === 'NotAllowedError' ? '未获得麦克风权限，请允许访问麦克风。'
          : name === 'NotFoundError' || name === 'NotReadableError' ? '无法使用麦克风，请检查设备连接和系统权限。'
          : error instanceof Error ? error.message : '录音失败。';
        onError(message);
      }
    } finally {
      if (current.current === task) { current.current = null; setPhase('idle'); }
    }
  }

  return {phase, label, start, cancel, stop: () => current.current?.session?.stop(), isBusy: () => current.current !== null};
}
