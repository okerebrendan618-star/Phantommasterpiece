import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';
import type { HeadPose, Point3, TrackedFaceFrame } from './types';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const EMA_LANDMARK = 0.55;
const EMA_BLEND = 0.5;

function smoothMap(target: Record<string, number>, next: Record<string, number>, a: number) {
  for (const k in next) target[k] = (target[k] ?? next[k]) * (1 - a) + next[k] * a;
}

function poseFromMatrix(data: number[] | Float32Array): HeadPose {
  // ZYX euler extraction from the row-major 4x4 facial transform matrix.
  const r00 = data[0], r10 = data[4], r20 = data[8];
  const r21 = data[9], r22 = data[10];
  const yaw = Math.atan2(-r20, Math.hypot(r21, r22));
  const pitch = Math.atan2(r21, r22);
  const roll = Math.atan2(r10, r00);
  const deg = 180 / Math.PI;
  return { yaw: yaw * deg, pitch: pitch * deg, roll: roll * deg };
}

/**
 * Standalone facial tracking engine. Independent of React so the same logic
 * can later be re-hosted inside the Android app (replacing MediaPipe Tasks
 * with MediaPipe Android).
 */
export class FaceTrackerEngine {
  private landmarker: FaceLandmarker | null = null;
  private raf = 0;
  private lastVideoTime = -1;
  private inferenceTimes: number[] = [];
  private lostSince = 0;
  private smoothedLandmarks: Point3[] | null = null;
  private smoothedBlend: Record<string, number> = {};
  private lastFrame: TrackedFaceFrame | null = null;
  private video: HTMLVideoElement | null = null;
  private initPromise: Promise<void> | null = null;

  running = false;
  onWarning: ((message: string) => void) | null = null;

  get ready() {
    return this.landmarker !== null;
  }

  async init(): Promise<void> {
    if (this.landmarker) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const fileset = await FilesetResolver.forVisionTasks(WASM_CDN);
        this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        });
      })().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  attach(video: HTMLVideoElement) {
    this.video = video;
  }

  start() {
    if (this.running || !this.landmarker) return;
    this.running = true;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  snapshot(): TrackedFaceFrame | null {
    return this.lastFrame;
  }

  dispose() {
    this.stop();
    this.landmarker?.close();
    this.landmarker = null;
    this.lastFrame = null;
    this.smoothedLandmarks = null;
    this.smoothedBlend = {};
    this.lastVideoTime = -1;
    this.video = null;
  }

  private tick = () => {
    if (!this.running) return;
    const video = this.video;
    const landmarker = this.landmarker;
    if (video && landmarker && video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      const t0 = performance.now();
      try {
        const result = landmarker.detectForVideo(video, t0);
        const inferMs = performance.now() - t0;
        this.inferenceTimes.push(inferMs);
        this.lastFrame = this.buildFrame(result);
        this.trackLoss(this.lastFrame !== null);
      } catch (err) {
        this.onWarning?.(err instanceof Error ? err.message : 'Inference error');
      }
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private buildFrame(result: FaceLandmarkerResult): TrackedFaceFrame | null {
    const lm = result.faceLandmarks?.[0];
    if (!lm || lm.length === 0) return null;

    if (this.smoothedLandmarks?.length !== lm.length) {
      this.smoothedLandmarks = lm.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    } else {
      for (let i = 0; i < lm.length; i++) {
        const s = this.smoothedLandmarks[i];
        s.x += (lm[i].x - s.x) * EMA_LANDMARK;
        s.y += (lm[i].y - s.y) * EMA_LANDMARK;
        s.z += (lm[i].z - s.z) * EMA_LANDMARK;
      }
    }

    const raw: Record<string, number> = {};
    for (const c of result.faceBlendshapes?.[0]?.categories ?? []) raw[c.categoryName] = c.score;
    smoothMap(this.smoothedBlend, raw, EMA_BLEND);

    let jitter = 0;
    if (this.lastFrame) {
      const prev = this.lastFrame.landmarks;
      let sum = 0;
      for (let i = 0; i < lm.length; i++) {
        sum += Math.abs(lm[i].x - prev[i].x) + Math.abs(lm[i].y - prev[i].y);
      }
      jitter = sum / lm.length;
    }
    const confidence = Math.max(0, Math.min(1, 1 - jitter * 120));

    const matrix = result.facialTransformationMatrixes?.[0]?.data;
    const pose: HeadPose = matrix ? poseFromMatrix(matrix as number[]) : { yaw: 0, pitch: 0, roll: 0 };

    const avgInfer =
      this.inferenceTimes.reduce((a, b) => a + b, 0) / Math.max(1, this.inferenceTimes.length);

    return {
      landmarks: this.smoothedLandmarks.map((p) => ({ ...p })),
      blendshapes: { ...this.smoothedBlend },
      pose,
      confidence,
      inferenceFps: Math.round(1000 / Math.max(avgInfer, 1e-3)),
      timestamp: performance.now(),
    };
  }

  private trackLoss(found: boolean) {
    const now = performance.now();
    if (found) {
      this.lostSince = 0;
      return;
    }
    if (!this.lostSince) {
      this.lostSince = now;
    } else if (now - this.lostSince > 3000) {
      this.lostSince = 0;
      this.onWarning?.('No face detected for 3s — center your face in the frame.');
    }
  }
}
