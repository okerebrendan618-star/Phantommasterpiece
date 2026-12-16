import { useEffect, useRef } from 'react';
import { Video, VideoOff, Wand2 } from 'lucide-react';

interface VideoPanelProps {
  title: string;
  /** 'video' renders a live <video>, 'canvas' renders the transform output */
  mode: 'video' | 'canvas';
  stream?: MediaStream | null;
  mirrored?: boolean;
  canvasRef?: React.MutableRefObject<HTMLCanvasElement | null>;
  active: boolean;
  statusLabel: string;
  statusTone: 'neutral' | 'good' | 'warn';
  emptyIcon?: 'camera' | 'wand';
  emptyText: string;
  badge?: string;
  videoRef?: React.MutableRefObject<HTMLVideoElement | null>;
  children?: React.ReactNode;
}

export function VideoPanel({
  title,
  mode,
  stream,
  mirrored,
  canvasRef,
  active,
  statusLabel,
  statusTone,
  emptyIcon = 'camera',
  emptyText,
  badge,
  videoRef,
  children,
}: VideoPanelProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const ref = videoRef ?? localVideoRef;

  useEffect(() => {
    if (mode !== 'video') return;
    const v = ref.current;
    if (v && v.srcObject !== (stream ?? null)) {
      v.srcObject = stream ?? null;
    }
    if (stream) v?.play().catch(() => undefined);
  }, [mode, stream, ref]);

  const toneClass =
    statusTone === 'good'
      ? 'text-teal-400'
      : statusTone === 'warn'
        ? 'text-amber-400'
        : 'text-zinc-500';

  const Icon = emptyIcon === 'wand' ? Wand2 : Video;

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.02] p-3">
      <div className="mb-2.5 flex items-center justify-between px-1">
        <span className="text-[12px] font-semibold uppercase tracking-wider text-zinc-300">
          {title}
        </span>
        <span className={`font-mono text-[10px] ${toneClass}`}>{statusLabel}</span>
      </div>
      <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-white/10 bg-black sm:aspect-[4/3]">
        {mode === 'video' ? (
          <video
            ref={(el) => {
              (ref as React.MutableRefObject<HTMLVideoElement | null>).current = el;
            }}
            autoPlay
            playsInline
            muted
            className={`h-full w-full object-cover ${mirrored ? 'scale-x-[-1]' : ''}`}
          />
        ) : (
          <canvas
            ref={(el) => {
              if (canvasRef) canvasRef.current = el;
            }}
            className="h-full w-full object-cover"
          />
        )}
        {!active && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/60 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04] ring-1 ring-white/10">
              <Icon size={20} className="text-zinc-500" />
            </div>
            <p className="max-w-[240px] text-[12px] leading-relaxed text-zinc-400">{emptyText}</p>
          </div>
        )}
        {badge && active && (
          <span className="absolute left-2 top-2 rounded-md bg-black/60 px-2 py-0.5 font-mono text-[10px] text-zinc-300">
            {badge}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

export { VideoOff };
