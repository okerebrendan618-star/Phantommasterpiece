import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FilesetResolver,
  FaceLandmarker,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';
import type { FaceFrame, FaceTrackerState, Landmark } from './types';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

interface UseFaceTrackerOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  active: boolean;
  log: (level: 'info' | 'success' | 'warning' | 'error', source: string, message: string) => void;
}

interface UseFaceTrackerResult extends FaceTrackerState {
  dispose: () => void;
  latestResultRef: React.MutableRefObject<FaceLandmarkerResult | null>;
}

function blendshapeMap(result: FaceLandmarkerResult): Record<string, number> {
  const cats = result.faceBlendshapes?.[0]?.categories;
  const map: Record<string, number> = {};
  if (!cats) return map;
  for (const c of cats) map[c.categoryName] = c.score;
  return map;
}

function extractFrame(result: FaceLandmarkerResult): FaceFrame | null {
  const lm = result.faceLandmarks?.[0];
  if (!lm || lm.length === 0) return null;
  const landmarks: Landmark[] = lm.map((p) => ({ x: p.x, y: p.y }));
  return { landmarks, blendshapes: blendshapeMap(result) };
}

export function useFaceTracker({ videoRef, active, log }: UseFaceTrackerOptions): UseFaceTrackerResult {
  const [state, setState] = useState<FaceTrackerState>({
    supported: typeof window !== 'undefined' && !!navigator.mediaDevices,
    loading: false,
    faceDetected: false,
    fps: 0,
    error: null,
    lastFrame: null,
  });
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const rafRef = useRef<number>(0);
  const lastVideoTimeRef = useRef(-1);
  const framesRef = useRef<number[]>([]);
  const lostSinceRef = useRef<number>(0);
  const latestResultRef = useRef<FaceLandmarkerResult | null>(null);

  const loop = useCallback(() => {
    const video = videoRef.current;
    const landmarker = landmarkerRef.current;
    if (!video || !landmarker) return;

    if (video.currentTime !== lastVideoTimeRef.current && video.readyState >= 2) {
      lastVideoTimeRef.current = video.currentTime;
      try {
        const result = landmarker.detectForVideo(video, performance.now());
        latestResultRef.current = result;
        const frame = extractFrame(result);
        const now = performance.now();
        framesRef.current.push(now);
        framesRef.current = framesRef.current.filter((t) => now - t < 1000);

        setState((prev) => ({
          ...prev,
          faceDetected: !!frame,
          fps: framesRef.current.length,
          lastFrame: frame ?? prev.lastFrame,
        }));

        if (!frame) {
          if (!lostSinceRef.current) lostSinceRef.current = now;
          else if (now - lostSinceRef.current > 3000) {
            lostSinceRef.current = 0;
            log('warning', 'face', 'No face detected for 3s — center your face in the frame.');
          }
        } else {
          lostSinceRef.current = 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Detection error';
        setState((prev) => ({ ...prev, error: msg }));
        log('error', 'face', `Detection failed: ${msg}`);
        return;
      }
    }
    rafRef.current = requestAnimationFrame(loop);
  }, [videoRef, log]);

  const dispose = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
    latestResultRef.current = null;
    lastVideoTimeRef.current = -1;
    setState({
      supported: true,
      loading: false,
      faceDetected: false,
      fps: 0,
      error: null,
      lastFrame: null,
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;

    (async () => {
      try {
        setState((s) => ({ ...s, loading: true, error: null }));
        log('info', 'face', 'Loading face landmark model (~4 MB, on-device)…');
        const fileset = await FilesetResolver.forVisionTasks(WASM_CDN);
        if (cancelled) return;
        const landmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: false,
        });
        if (cancelled) {
          landmarker.close();
          return;
        }
        landmarkerRef.current = landmarker;
        setState((s) => ({ ...s, loading: false }));
        log('success', 'face', 'Face tracking active (478 landmarks, 52 expressions)');
        rafRef.current = requestAnimationFrame(loop);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load model';
        setState((s) => ({ ...s, loading: false, error: msg }));
        log('error', 'face', `Model load failed: ${msg}`);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
    };
  }, [active, loop, log]);

  return { ...state, dispose, latestResultRef };
}
