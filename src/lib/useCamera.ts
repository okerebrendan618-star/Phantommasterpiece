import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraState, TrackSummary } from './types';

interface UseCameraResult extends CameraState {
  start: () => Promise<void>;
  stop: () => void;
  track: TrackSummary | null;
  hasAudio: boolean;
}

export function useCamera(log: (level: 'info' | 'success' | 'warning' | 'error', source: string, message: string) => void): UseCameraResult {
  const [state, setState] = useState<CameraState>({
    stream: null,
    active: false,
    error: null,
    resolution: '',
    fps: 0,
  });
  const [track, setTrack] = useState<TrackSummary | null>(null);
  const [hasAudio, setHasAudio] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setHasAudio(false);
    setTrack(null);
    setState({
      stream: null,
      active: false,
      error: null,
      resolution: '',
      fps: 0,
    });
  }, []);

  const start = useCallback(async () => {
    if (streamRef.current) return;
    try {
      log('info', 'camera', 'Requesting camera + microphone permission…');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings();
      setHasAudio(stream.getAudioTracks().length > 0);
      setTrack(
        settings
          ? {
              width: settings.width ?? 0,
              height: settings.height ?? 0,
              frameRate: Math.round(settings.frameRate ?? 0),
            }
          : null
      );
      setState({
        stream,
        active: true,
        error: null,
        resolution: settings ? `${settings.width}x${settings.height}` : '',
        fps: Math.round(settings?.frameRate ?? 0),
      });
      log('success', 'camera', `Camera active at ${settings?.width ?? '?'}x${settings?.height ?? '?'} @ ${Math.round(settings?.frameRate ?? 0)} fps`);
    } catch (err) {
      const name = err instanceof Error ? err.name : 'UnknownError';
      let msg: string;
      if (name === 'NotAllowedError') {
        msg = 'Camera permission denied. Enable camera access in Settings → Safari → Camera (or reload and allow).';
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        msg = 'No usable camera found on this device.';
      } else if (name === 'NotReadableError') {
        msg = 'Camera is in use by another app. Close other camera apps and try again.';
      } else {
        msg = `Could not start camera (${name}).`;
      }
      setState((s) => ({ ...s, active: false, error: msg }));
      log('error', 'camera', msg);
    }
  }, [log]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return { ...state, start, stop, track, hasAudio };
}
