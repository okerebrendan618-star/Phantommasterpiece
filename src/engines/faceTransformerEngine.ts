import Delaunator from 'delaunator';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { LogFn, TrackedFaceFrame } from './types';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const STABLE_ANCHORS = [33, 263, 1, 152, 61, 291, 10];
const TARGET_FIT = 0.72;

interface ReferenceData {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  landmarks: { x: number; y: number }[];
  triangles: Uint32Array;
  center: { x: number; y: number };
  radius: number;
}

function centroidOf(pts: { x: number; y: number }[]): { x: number; y: number } {
  let sx = 0, sy = 0;
  for (const p of pts) { sx += p.x; sy += p.y; }
  return { x: sx / pts.length, y: sy / pts.length };
}

function spreadOf(pts: { x: number; y: number }[], c: { x: number; y: number }): number {
  let max = 0;
  for (const p of pts) max = Math.max(max, Math.hypot(p.x - c.x, p.y - c.y));
  return max;
}

/**
 * Genuine mesh-warp face transformation: the reference photo is re-drawn every
 * frame as hundreds of textured triangles whose destination positions come
 * from the live facial landmarks, so the reference face follows the user's
 * expressions, blinks, mouth and head movement. React-independent.
 *
 * This is a geometric warp engine (PROTOTYPE tier), not a generative neural
 * reenactment model — see the in-app report for why.
 */
export class FaceTransformerEngine {
  private ref: ReferenceData | null = null;
  private raf = 0;
  private lastFrameTs = 0;
  private renderTimes: number[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private trackerRef: (() => TrackedFaceFrame | null) | null = null;
  private videoStream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private landmarkerImage: FaceLandmarker | null = null;

  mirrored = true;
  quality = 0.75;
  /** 0..1 influence of live expression displacement onto the reference mesh */
  expressionStrength = 1;
  renderFps = 0;
  active = false;
  onError: ((msg: string) => void) | null = null;

  get loaded() {
    return this.ref !== null;
  }

  setTrackerSource(getFrame: () => TrackedFaceFrame | null) {
    this.trackerRef = getFrame;
  }

  async loadReference(dataUrl: string, log: LogFn): Promise<void> {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    if (!this.landmarkerImage) {
      const fileset = await FilesetResolver.forVisionTasks(WASM_CDN);
      this.landmarkerImage = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'IMAGE',
        numFaces: 1,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      });
    }
    const result = this.landmarkerImage.detect(bitmap);
    const lm = result.faceLandmarks?.[0];
    if (!lm || lm.length === 0) {
      bitmap.close();
      throw new Error('No face found in the reference image — use a clear, front-facing photo.');
    }

    const pts = lm.map((p) => ({ x: p.x, y: p.y }));
    const center = centroidOf(pts);
    const radius = spreadOf(pts, center);
    const padded = pts.map((p) => ({
      x: center.x + (p.x - center.x) * 1.12,
      y: center.y + (p.y - center.y) * 1.12,
    }));
    const delaunay = new Delaunator(padded.flatMap((p) => [p.x, p.y]));
    const anchors = STABLE_ANCHORS.map((i) => pts[i]);

    const prev = this.ref;
    this.ref = {
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      landmarks: pts,
      triangles: delaunay.triangles,
      center,
      radius,
    };
    if (prev) prev.bitmap.close();

    const ac = centroidOf(anchors);
    log('success', 'transform', `Reference ready: ${bitmap.width}x${bitmap.height}, ${delaunay.triangles.length / 3} mesh triangles, face scale ${(radius / Math.hypot(anchors[0].x - ac.x, anchors[0].y - ac.y)).toFixed(2)}`);
  }

  clearReference() {
    this.ref?.bitmap.close();
    this.ref = null;
    this.renderFps = 0;
    this.renderTimes = [];
    this.clearCanvas();
  }

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  /** Live camera video, used only to sample a soft backdrop behind the warped face. */
  setBackdrop(video: HTMLVideoElement | null, stream: MediaStream | null) {
    this.video = video;
    this.videoStream = stream;
  }

  start() {
    if (this.active || !this.ref) return;
    this.active = true;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.active = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.renderFps = 0;
  }

  private clearCanvas() {
    const canvas = this.canvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  private tick = () => {
    if (!this.active) return;
    const frame = this.trackerRef?.() ?? null;
    if (frame && frame.timestamp !== this.lastFrameTs) {
      this.lastFrameTs = frame.timestamp;
      const t0 = performance.now();
      try {
        this.render(frame);
        const dt = performance.now() - t0;
        this.renderTimes.push(dt);
        if (this.renderTimes.length > 45) this.renderTimes.shift();
        this.renderFps = Math.round(
          1000 / Math.max(this.renderTimes.reduce((a, b) => a + b, 0) / this.renderTimes.length, 1e-3)
        );
      } catch (err) {
        this.onError?.(err instanceof Error ? err.message : 'Render error');
      }
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private render(frame: TrackedFaceFrame) {
    const ref = this.ref;
    const canvas = this.canvas;
    if (!ref || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const q = this.quality;
    const W = Math.max(2, Math.round((canvas.clientWidth || 480) * q));
    const H = Math.max(2, Math.round((canvas.clientHeight || 640) * q));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }

    this.drawBackdrop(ctx, W, H);

    // Map live landmarks into output space so the phantom face sits where the
    // user's face is, scaled to a consistent size.
    const anchorsLive = STABLE_ANCHORS.map((i) => ({
      x: this.mx(frame.landmarks[i].x, W),
      y: frame.landmarks[i].y * H,
    }));
    const liveCenter = centroidOf(anchorsLive);
    const liveRadius = spreadOf(anchorsLive, liveCenter);
    const refAnchors = STABLE_ANCHORS.map((i) => ref.landmarks[i]);
    const refAnchorCenter = centroidOf(refAnchors);
    const refAnchorRadius = spreadOf(refAnchors, refAnchorCenter);
    const scale = ((liveRadius / Math.max(refAnchorRadius, 1e-6)) * 0.4 + 0.6) *
      (Math.min(W, H) * TARGET_FIT) / (2 * ref.radius);
    const outCenter = { x: W / 2, y: H / 2 };

    const dest = frame.landmarks.map((p) => ({
      x: outCenter.x + (this.mx(p.x, W) - liveCenter.x) * scale * (0.55 + 0.45 * this.expressionStrength),
      y: outCenter.y + (p.y * H - liveCenter.y) * scale * (0.55 + 0.45 * this.expressionStrength),
    }));

    const tris = ref.triangles;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    for (let t = 0; t < tris.length; t += 3) {
      this.drawTriangle(ctx, ref, dest, tris[t], tris[t + 1], tris[t + 2]);
    }
  }

  private mx(nx: number, w: number) {
    return this.mirrored ? (1 - nx) * w : nx * w;
  }

  private drawTriangle(
    ctx: CanvasRenderingContext2D,
    ref: ReferenceData,
    dest: { x: number; y: number }[],
    ia: number, ib: number, ic: number
  ) {
    // Convert normalised reference landmarks into actual image pixels.
    const r0 = {
      x: ref.landmarks[ia].x * ref.width,
      y: ref.landmarks[ia].y * ref.height,
    };

    const r1 = {
      x: ref.landmarks[ib].x * ref.width,
      y: ref.landmarks[ib].y * ref.height,
    };

    const r2 = {
      x: ref.landmarks[ic].x * ref.width,
      y: ref.landmarks[ic].y * ref.height,
    };
    const d0 = dest[ia], d1 = dest[ib], d2 = dest[ic];

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(d0.x, d0.y);
    ctx.lineTo(d1.x, d1.y);
    ctx.lineTo(d2.x, d2.y);
    ctx.closePath();
    ctx.clip();

    const denom = (r1.y - r2.y) * (r0.x - r2.x) + (r2.x - r1.x) * (r0.y - r2.y);
    if (Math.abs(denom) < 1e-9) {
      ctx.restore();
      return;
    }
    const a = ((r1.y - r2.y) * d0.x + (r2.y - r0.y) * d1.x + (r0.y - r1.y) * d2.x) / denom;
    const b = ((r1.y - r2.y) * d0.y + (r2.y - r0.y) * d1.y + (r0.y - r1.y) * d2.y) / denom;
    const c = ((r2.x - r1.x) * d0.x + (r0.x - r2.x) * d1.x + (r1.x - r0.x) * d2.x) / denom;
    const d = ((r2.x - r1.x) * d0.y + (r0.x - r2.x) * d1.y + (r1.x - r0.x) * d2.y) / denom;
    const e = d0.x - a * r0.x - c * r0.y;
    const f = d0.y - b * r0.x - d * r0.y;

    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(ref.bitmap, 0, 0);
    ctx.restore();
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number) {
    ctx.fillStyle = '#0b0b10';
    ctx.fillRect(0, 0, W, H);
    const video = this.video;
    if (video && video.readyState >= 2 && video.videoWidth) {
      ctx.save();
      ctx.filter = 'blur(14px) brightness(0.35)';
      const vw = video.videoWidth, vh = video.videoHeight;
      const s = Math.max(W / vw, H / vh);
      const dw = vw * s, dh = vh * s;
      if (this.mirrored) {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, (W - dw) / 2, (H - dh) / 2, dw, dh);
      ctx.restore();
    }
  }

  dispose() {
    this.stop();
    this.clearReference();
    this.landmarkerImage?.close();
    this.landmarkerImage = null;
    this.canvas = null;
    this.trackerRef = null;
    this.video = null;
    this.videoStream = null;
  }
}
