import { useEffect, useRef } from 'react';
import type { FaceTrackerState } from '@/lib/types';

interface CameraViewProps {
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  stream: MediaStream | null;
  mirrored: boolean;
  showOverlay: boolean;
  tracker: FaceTrackerState | null;
  showLandmarks: boolean;
  placeholder: React.ReactNode;
}

function drawOverlay(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  tracker: FaceTrackerState
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (
    canvas.width !== video.videoWidth ||
    canvas.height !== video.videoHeight
  ) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const frame = tracker.lastFrame;
  if (!frame) return;

  ctx.fillStyle = 'rgba(45, 212, 191, 0.85)';
  const r = Math.max(1.2, canvas.width / 640);
  for (const p of frame.landmarks) {
    ctx.fillRect(p.x * canvas.width - r / 2, p.y * canvas.height - r / 2, r, r);
  }
}

export function CameraView({
  videoRef,
  stream,
  mirrored,
  showOverlay,
  tracker,
  showLandmarks,
  placeholder,
}: CameraViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!showLandmarks || !tracker?.faceDetected) return;
    let raf = 0;
    const tick = () => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (canvas && video && video.videoWidth) drawOverlay(canvas, video, tracker);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [showLandmarks, tracker, videoRef]);

  return (
    <div className="relative aspect-[9/16] w-full overflow-hidden rounded-2xl border border-white/10 bg-black sm:aspect-video">
      {stream ? (
        <>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`h-full w-full object-cover ${mirrored ? 'scale-x-[-1]' : ''}`}
          />
          {showOverlay && (
            <canvas
              ref={canvasRef}
              className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${mirrored ? 'scale-x-[-1]' : ''}`}
            />
          )}
        </>
      ) : (
        placeholder
      )}
    </div>
  );
}
