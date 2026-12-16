import { useRef, useState } from 'react';
import { ChevronDown, Ghost, Radio, Video, VideoOff } from 'lucide-react';
import { CameraView } from '@/components/CameraView';
import { LogConsole } from '@/components/LogConsole';
import { ReferenceUploader } from '@/components/ReferenceUploader';
import { StatusGrid, type StatusItem } from '@/components/StatusGrid';
import { useCamera } from '@/lib/useCamera';
import { useEventLog } from '@/lib/useEventLog';
import { useFaceTracker } from '@/lib/useFaceTracker';

const EXPRESSIONS: { key: string; label: string }[] = [
  { key: 'eyeBlinkLeft', label: 'Blink L' },
  { key: 'eyeBlinkRight', label: 'Blink R' },
  { key: 'jawOpen', label: 'Jaw' },
  { key: 'mouthSmileLeft', label: 'Smile L' },
  { key: 'mouthSmileRight', label: 'Smile R' },
  { key: 'browInnerUp', label: 'Brows' },
  { key: 'mouthPucker', label: 'Pucker' },
];

function FeasibilityCard() {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03]">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <span className="flex items-center gap-2.5">
          <Radio size={16} className="text-teal-400" />
          <span className="text-[14px] font-semibold">Android integration feasibility</span>
          <span className="rounded-full bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-400">
            M1 REPORT
          </span>
        </span>
        <ChevronDown size={16} className={`text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-white/5 px-5 py-4 text-[13px] leading-relaxed text-zinc-400">
          <p>
            <span className="font-semibold text-zinc-200">External virtual camera — NOT AVAILABLE.</span>{' '}
            Android has no public API for a normal app to publish a camera that WhatsApp, Discord or any
            other app can select. The official virtual-camera system only works for privileged system apps
            or rooted devices.
          </p>
          <p>
            <span className="font-semibold text-zinc-200">External virtual microphone — NOT AVAILABLE</span>{' '}
            without root. One exception exists (an adb-granted routing permission, Android 13+) but it needs
            a one-time computer pairing and resets — kept as a fallback.
          </p>
          <p>
            <span className="font-semibold text-teal-400">Screen sharing — VERIFIED.</span> The one
            legitimate, free, no-root route into WhatsApp and Discord calls: run Phantom fullscreen and
            share your screen during the call. The transformed face appears in the call's share slot rather
            than the camera slot.
          </p>
          <p>
            <span className="font-semibold text-zinc-200">In-app transformation — VERIFIED.</span> Fully
            supported on-device; the full pipeline (tracking, transformation, voice) runs inside Phantom's
            own call layer.
          </p>
        </div>
      )}
    </section>
  );
}

export default function App() {
  const { entries, log, clear } = useEventLog();
  const camera = useCamera(log);
  const [mirror, setMirror] = useState(true);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [referenceUrl, setReferenceUrl] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const tracker = useFaceTracker({ videoRef, active: camera.active, log });

  // Sync the stream into the video element (React 18 + srcObject needs a manual effect).
  const stream = camera.stream;
  const streamRefEffect = useRef<MediaStream | null>(null);
  if (stream && streamRefEffect.current !== stream) {
    streamRefEffect.current = stream;
    queueMicrotask(() => {
      const v = videoRef.current;
      if (v && v.srcObject !== stream) v.srcObject = stream;
      v?.play().catch(() => undefined);
    });
  }

  const blend = tracker.lastFrame?.blendshapes ?? {};
  const get = (k: string) => Math.round((blend[k] ?? 0) * 100);

  const statuses: StatusItem[] = [
    camera.active
      ? { label: 'Camera', state: 'active', detail: `${camera.resolution} @ ${camera.fps} fps` }
      : camera.error
        ? { label: 'Camera', state: 'error', detail: 'permission / start error' }
        : { label: 'Camera', state: 'idle' },
    camera.active
      ? camera.hasAudio
        ? { label: 'Microphone', state: 'active', detail: 'capture ready' }
        : { label: 'Microphone', state: 'error', detail: 'not granted' }
      : { label: 'Microphone', state: 'idle' },
    tracker.loading
      ? { label: 'Face detection', state: 'loading', detail: 'loading model…' }
      : tracker.error
        ? { label: 'Face detection', state: 'error', detail: 'model failed' }
        : camera.active
          ? { label: 'Face detection', state: tracker.faceDetected ? 'active' : 'loading', detail: tracker.faceDetected ? 'face found' : 'searching…' }
          : { label: 'Face detection', state: 'idle' },
    camera.active && tracker.faceDetected
      ? { label: 'Expression tracking', state: 'active', detail: `${tracker.fps} fps` }
      : { label: 'Expression tracking', state: 'idle' },
    referenceUrl
      ? { label: 'Reference image', state: 'active', detail: 'stored locally' }
      : { label: 'Reference image', state: 'idle', detail: 'none' },
    { label: 'Android link', state: 'idle', detail: 'M2 — not built yet' },
    { label: 'Video transmission', state: 'idle', detail: 'M3 — not built yet' },
    { label: 'Audio transmission', state: 'idle', detail: 'M3 — not built yet' },
    { label: 'Transformation', state: 'idle', detail: 'M5 — not built yet' },
  ];

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-5 px-4 pb-10 pt-6 safe-bottom sm:max-w-2xl">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-400/10 ring-1 ring-teal-400/30">
            <Ghost size={18} className="text-teal-400" />
          </div>
          <div>
            <h1 className="text-[17px] font-bold leading-tight tracking-tight">Phantom</h1>
            <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              Real-time face &amp; voice transformation
            </p>
          </div>
        </div>
        <span className="rounded-full border border-white/10 px-2.5 py-1 font-mono text-[10px] text-zinc-500">
          MILESTONE 1
        </span>
      </header>

      <CameraView
        videoRef={videoRef}
        stream={camera.stream}
        mirrored={mirror}
        showOverlay={showLandmarks && camera.active}
        tracker={tracker}
        showLandmarks={showLandmarks}
        placeholder={
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.04] ring-1 ring-white/10">
              <Video size={22} className="text-zinc-500" />
            </div>
            <p className="text-[14px] font-medium text-zinc-300">Camera is off</p>
            <p className="max-w-[240px] text-[12px] leading-relaxed text-zinc-500">
              Start the camera to see your live preview and face tracking. Everything is processed on this
              device — nothing is streamed anywhere yet.
            </p>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        {camera.active ? (
          <button
            onClick={() => {
              log('info', 'camera', 'Stopping camera.');
              tracker.dispose();
              camera.stop();
            }}
            className="flex items-center gap-2 rounded-xl bg-rose-500/15 px-4 py-2.5 text-[13px] font-semibold text-rose-400 ring-1 ring-rose-500/30 transition-colors hover:bg-rose-500/25"
          >
            <VideoOff size={15} /> Stop camera
          </button>
        ) : (
          <button
            onClick={() => camera.start()}
            className="flex items-center gap-2 rounded-xl bg-teal-400 px-4 py-2.5 text-[13px] font-semibold text-teal-950 transition-colors hover:bg-teal-300"
          >
            <Video size={15} /> Start camera
          </button>
        )}
        <button
          onClick={() => setMirror(!mirror)}
          className="rounded-xl border border-white/10 px-3.5 py-2.5 text-[13px] font-medium text-zinc-300 transition-colors hover:bg-white/5"
        >
          {mirror ? 'Mirrored' : 'Normal'}
        </button>
        <button
          onClick={() => setShowLandmarks(!showLandmarks)}
          disabled={!camera.active}
          className="rounded-xl border border-white/10 px-3.5 py-2.5 text-[13px] font-medium text-zinc-300 transition-colors hover:bg-white/5 disabled:opacity-40"
        >
          {showLandmarks ? 'Overlay on' : 'Overlay off'}
        </button>
      </div>

      {camera.active && tracker.faceDetected && (
        <div className="flex flex-wrap gap-1.5">
          {EXPRESSIONS.map((e) => (
            <span
              key={e.key}
              className={`rounded-lg border px-2 py-1 font-mono text-[10px] ${
                get(e.key) > 40
                  ? 'border-teal-400/40 bg-teal-400/10 text-teal-300'
                  : 'border-white/10 text-zinc-500'
              }`}
            >
              {e.label} {get(e.key)}
            </span>
          ))}
        </div>
      )}

      <StatusGrid items={statuses} />

      <ReferenceUploader referenceUrl={referenceUrl} onChange={setReferenceUrl} log={log} />

      <FeasibilityCard />

      <LogConsole entries={entries} onClear={clear} />

      <p className="text-center text-[11px] leading-relaxed text-zinc-600">
        Transformed output must always be disclosed to the people you call. Covert impersonation is not
        supported.
      </p>
    </div>
  );
}
