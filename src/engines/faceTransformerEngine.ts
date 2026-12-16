import Delaunator from 'delaunator';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { LogFn, TrackedFaceFrame } from './types';

const WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20/wasm';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const STABLE_ANCHORS = [33, 263, 1, 152, 61, 291, 10];

interface Point {
  x: number;
  y: number;
}

interface ReferenceData {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  landmarks: Point[];
  triangles: Uint32Array;
  center: Point;
  radius: number;
}

function centroidOf(pts: Point[]): Point {
  let sx = 0;
  let sy = 0;

  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }

  return {
    x: sx / pts.length,
    y: sy / pts.length,
  };
}

function spreadOf(pts: Point[], center: Point): number {
  let max = 0;

  for (const p of pts) {
    max = Math.max(
      max,
      Math.hypot(p.x - center.x, p.y - center.y)
    );
  }

  return max;
}

export class FaceTransformerEngine {
  private ref: ReferenceData | null = null;

  private raf = 0;
  private lastFrameTs = -1;
  private renderTimes: number[] = [];

  private canvas: HTMLCanvasElement | null = null;

  private trackerRef:
    | (() => TrackedFaceFrame | null)
    | null = null;

  private videoStream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;

  private landmarkerImage: FaceLandmarker | null = null;

  // Reusable rendering buffers.
  private faceCanvas: HTMLCanvasElement | null = null;
  private maskCanvas: HTMLCanvasElement | null = null;

  private faceCtx: CanvasRenderingContext2D | null = null;
  private maskCtx: CanvasRenderingContext2D | null = null;

  mirrored = true;

  quality = 0.75;

  expressionStrength = 1;

  renderFps = 0;

  active = false;

  onError: ((msg: string) => void) | null = null;

  get loaded() {
    return this.ref !== null;
  }

  setTrackerSource(
    getFrame: () => TrackedFaceFrame | null
  ) {
    this.trackerRef = getFrame;
  }

  async loadReference(
    dataUrl: string,
    log: LogFn
  ): Promise<void> {
    const res = await fetch(dataUrl);

    if (!res.ok) {
      throw new Error('Could not read the reference image.');
    }

    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);

    try {
      if (!this.landmarkerImage) {
        const fileset =
          await FilesetResolver.forVisionTasks(WASM_CDN);

        this.landmarkerImage =
          await FaceLandmarker.createFromOptions(
            fileset,
            {
              baseOptions: {
                modelAssetPath: MODEL_URL,
                delegate: 'GPU',
              },
              runningMode: 'IMAGE',
              numFaces: 1,
              outputFaceBlendshapes: false,
              outputFacialTransformationMatrixes: false,
            }
          );
      }

      const result = this.landmarkerImage.detect(bitmap);
      const lm = result.faceLandmarks?.[0];

      if (!lm || lm.length < 400) {
        throw new Error(
          'No usable face found. Try a clear, front-facing reference photo.'
        );
      }

      const pts = lm.map((p) => ({
        x: p.x,
        y: p.y,
      }));

      const center = centroidOf(pts);
      const radius = spreadOf(pts, center);

      const padded = pts.map((p) => ({
        x: center.x + (p.x - center.x) * 1.12,
        y: center.y + (p.y - center.y) * 1.12,
      }));

      const delaunay = new Delaunator(
        padded.flatMap((p) => [p.x, p.y])
      );

      const previous = this.ref;

      this.ref = {
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
        landmarks: pts,
        triangles: delaunay.triangles,
        center,
        radius,
      };

      if (previous) {
        previous.bitmap.close();
      }

      const anchors = STABLE_ANCHORS.map(
        (i) => pts[i]
      );

      const anchorCenter = centroidOf(anchors);

      log(
        'success',
        'transform',
        `Reference ready: ${bitmap.width}x${bitmap.height}, ${delaunay.triangles.length / 3} triangles.`
      );
    } catch (err) {
      bitmap.close();
      throw err;
    }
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

  setBackdrop(
    video: HTMLVideoElement | null,
    stream: MediaStream | null
  ) {
    this.video = video;
    this.videoStream = stream;
  }

  start() {
    if (this.active || !this.ref) return;

    this.active = true;
    this.lastFrameTs = -1;

    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.active = false;

    if (this.raf) {
      cancelAnimationFrame(this.raf);
    }

    this.raf = 0;
    this.renderFps = 0;
  }

  private clearCanvas() {
    const canvas = this.canvas;

    if (!canvas) return;

    const ctx = canvas.getContext('2d');

    ctx?.clearRect(
      0,
      0,
      canvas.width,
      canvas.height
    );
  }

  private prepareBuffers(
    width: number,
    height: number
  ) {
    if (!this.faceCanvas) {
      this.faceCanvas = document.createElement('canvas');
      this.faceCtx = this.faceCanvas.getContext('2d');
    }

    if (!this.maskCanvas) {
      this.maskCanvas = document.createElement('canvas');
      this.maskCtx = this.maskCanvas.getContext('2d');
    }

    if (
      !this.faceCtx ||
      !this.maskCtx ||
      !this.faceCanvas ||
      !this.maskCanvas
    ) {
      throw new Error(
        'Could not initialize the face rendering buffers.'
      );
    }

    if (
      this.faceCanvas.width !== width ||
      this.faceCanvas.height !== height
    ) {
      this.faceCanvas.width = width;
      this.faceCanvas.height = height;
    }

    if (
      this.maskCanvas.width !== width ||
      this.maskCanvas.height !== height
    ) {
      this.maskCanvas.width = width;
      this.maskCanvas.height = height;
    }
  }

  private tick = () => {
    if (!this.active) return;

    try {
      const frame = this.trackerRef?.() ?? null;

      if (
        frame &&
        frame.timestamp !== this.lastFrameTs
      ) {
        this.lastFrameTs = frame.timestamp;

        const startTime = performance.now();

        this.render(frame);

        const elapsed = performance.now() - startTime;

        this.renderTimes.push(elapsed);

        if (this.renderTimes.length > 30) {
          this.renderTimes.shift();
        }

        const average =
          this.renderTimes.reduce(
            (a, b) => a + b,
            0
          ) / this.renderTimes.length;

        this.renderFps = Math.round(
          1000 / Math.max(average, 1)
        );
      }
    } catch (err) {
      this.onError?.(
        err instanceof Error
          ? err.message
          : 'Face rendering failed.'
      );
    }

    if (this.active) {
      this.raf = requestAnimationFrame(this.tick);
    }
  };

  private render(frame: TrackedFaceFrame) {
    const ref = this.ref;
    const canvas = this.canvas;

    if (!ref || !canvas) return;

    const ctx = canvas.getContext('2d');

    if (!ctx) {
      throw new Error('Output canvas context unavailable.');
    }

    const W = Math.max(
      2,
      Math.round((canvas.clientWidth || 480) * this.quality)
    );

    const H = Math.max(
      2,
      Math.round((canvas.clientHeight || 640) * this.quality)
    );

    if (
      canvas.width !== W ||
      canvas.height !== H
    ) {
      canvas.width = W;
      canvas.height = H;
    }

    this.prepareBuffers(W, H);

    const faceCtx = this.faceCtx!;
    const faceCanvas = this.faceCanvas!;
    const maskCtx = this.maskCtx!;
    const maskCanvas = this.maskCanvas!;

    faceCtx.clearRect(0, 0, W, H);
    maskCtx.clearRect(0, 0, W, H);

    const dest = frame.landmarks.map((p) => ({
      x: this.mx(p.x, W),
      y: p.y * H,
    }));

    faceCtx.imageSmoothingEnabled = true;
    faceCtx.imageSmoothingQuality = 'high';

    for (
      let t = 0;
      t < ref.triangles.length;
      t += 3
    ) {
      this.drawTriangle(
        faceCtx,
        ref,
        dest,
        ref.triangles[t],
        ref.triangles[t + 1],
        ref.triangles[t + 2]
      );
    }

    // Build a softened alpha mask from the warped face.
    maskCtx.save();

    maskCtx.filter = 'blur(5px)';

    maskCtx.drawImage(
      faceCanvas,
      0,
      0,
      W,
      H
    );

    maskCtx.restore();

    // Apply the softened mask to the face layer.
    faceCtx.save();

    faceCtx.globalCompositeOperation = 'destination-in';

    faceCtx.drawImage(
      maskCanvas,
      0,
      0,
      W,
      H
    );

    faceCtx.restore();

    // Draw the live camera backdrop.
    this.drawBackdrop(ctx, W, H);

    // Composite the transformed face over the backdrop.
    ctx.save();

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    ctx.drawImage(
      faceCanvas,
      0,
      0,
      W,
      H
    );

    ctx.restore();
  }

  private mx(nx: number, width: number) {
    return this.mirrored
      ? (1 - nx) * width
      : nx * width;
  }

  private drawTriangle(
    ctx: CanvasRenderingContext2D,
    ref: ReferenceData,
    dest: Point[],
    ia: number,
    ib: number,
    ic: number
  ) {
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

    const d0 = dest[ia];
    const d1 = dest[ib];
    const d2 = dest[ic];

    if (!d0 || !d1 || !d2) return;

    const denom =
      (r1.y - r2.y) * (r0.x - r2.x) +
      (r2.x - r1.x) * (r0.y - r2.y);

    if (Math.abs(denom) < 1e-9) return;

    const a =
      ((r1.y - r2.y) * d0.x +
        (r2.y - r0.y) * d1.x +
        (r0.y - r1.y) * d2.x) /
      denom;

    const b =
      ((r1.y - r2.y) * d0.y +
        (r2.y - r0.y) * d1.y +
        (r0.y - r1.y) * d2.y) /
      denom;

    const c =
      ((r2.x - r1.x) * d0.x +
        (r0.x - r2.x) * d1.x +
        (r1.x - r0.x) * d2.x) /
      denom;

    const d =
      ((r2.x - r1.x) * d0.y +
        (r0.x - r2.x) * d1.y +
        (r1.x - r0.x) * d2.y) /
      denom;

    const e = d0.x - a * r0.x - c * r0.y;
    const f = d0.y - b * r0.x - d * r0.y;

    ctx.save();

    ctx.beginPath();
    ctx.moveTo(d0.x, d0.y);
    ctx.lineTo(d1.x, d1.y);
    ctx.lineTo(d2.x, d2.y);
    ctx.closePath();

    ctx.clip();

    ctx.transform(a, b, c, d, e, f);

    ctx.drawImage(
      ref.bitmap,
      0,
      0,
      ref.width,
      ref.height
    );

    ctx.restore();
  }

  private drawBackdrop(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number
  ) {
    ctx.save();

    ctx.fillStyle = '#0b0b10';
    ctx.fillRect(0, 0, W, H);

    const video = this.video;

    if (
      video &&
      video.readyState >= 2 &&
      video.videoWidth > 0
    ) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;

      const scale = Math.max(
        W / vw,
        H / vh
      );

      const dw = vw * scale;
      const dh = vh * scale;

      ctx.filter = 'blur(14px) brightness(0.35)';

      if (this.mirrored) {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
      }

      ctx.drawImage(
        video,
        (W - dw) / 2,
        (H - dh) / 2,
        dw,
        dh
      );
    }

    ctx.restore();
  }

  dispose() {
    this.stop();

    this.clearReference();

    this.landmarkerImage?.close();
    this.landmarkerImage = null;

    this.faceCanvas = null;
    this.maskCanvas = null;

    this.faceCtx = null;
    this.maskCtx = null;

    this.canvas = null;
    this.trackerRef = null;
    this.video = null;
    this.videoStream = null;
  }
}
