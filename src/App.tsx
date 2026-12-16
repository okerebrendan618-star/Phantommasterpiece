import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { Brand } from '@/components/Brand';
import { LogConsole } from '@/components/LogConsole';
import { ReferenceUploader } from '@/components/ReferenceUploader';
import { StatusGrid, type StatusItem } from '@/components/StatusGrid';
import { VideoPanel } from '@/components/VideoPanel';
import { useEngines } from '@/engines/EngineProvider';
import { useCamera } from '@/lib/useCamera';
import { useEventLog } from '@/lib/useEventLog';
import type { ModuleStatus } from '@/engines/types';

const EXPRESSIONS: { key: string; label: string }[] = [
  { key: 'eyeBlinkLeft', label: 'Blink L' },
  { key: 'eyeBlinkRight', label: 'Blink R' },
  { key: 'jawOpen', label: 'Jaw' },
  { key: 'mouthSmileLeft', label: 'Smile L' },
  { key: 'mouthSmileRight', label: 'Smile R' },
  { key: 'browInnerUp', label: 'Brows' },
  { key: 'mouthPucker', label: 'Pucker' },
];

const STATUS_TEXT: Record<ModuleStatus, string> = {
  implemented: 'IMPLEMENTED',
  prototype: 'PROTOTYPE',
  experimental: 'EXPERIMENTAL',
  'not-implemented': 'NOT IMPLEMENTED',
  'hardware-dependent': 'HARDWARE-DEPENDENT',
};

const STATUS_BADGE_STYLE: Record<ModuleStatus, string> = {
  implemented: 'bg-teal-400/10 text-teal-300 ring-teal-400/30',
  prototype: 'bg-amber-400/10 text-amber-300 ring-amber-400/30',
  experimental: 'bg-sky-400/10 text-sky-300 ring-sky-400/30',
  'not-implemented': 'bg-zinc-400/10 text-zinc-400 ring-zinc-400/20',
  'hardware-dependent': 'bg-orange-400/10 text-orange-300 ring-orange-400/30',
};

function StatusBadge({
  status,
  label,
}: {
  status: ModuleStatus;
  label: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg py-1">
      <span className="text-[11px] text-zinc-400">{label}</span>
      <span
        className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[9px] font-semibold tracking-wider ring-1 ${STATUS_BADGE_STYLE[status]}`}
      >
        {STATUS_TEXT[status]}
      </span>
    </div>
  );
}

export default function App() {
  const { tracker, transformer, voice } = useEngines();
  const { entries, log, clear } = useEventLog();
  const camera = useCamera(log);

  const [referenceUrl, setReferenceUrl] = useState<string | null>(null);
  const [refReady, setRefReady] = useState(false);
  const [transformOn, setTransformOn] = useState(false);
  const [monitorOn, setMonitorOn] = useState(false);
  const [levels, setLevels] = useState({ in: 0, out: 0 });
  const [semis, setSemis] = useState(voice.currentParams.semitones);
  const [resonance, setResonance] = useState(
    voice.currentParams.resonanceDb
  );
  const [, setTick] = useState(0);

  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const outCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Refresh engine status at 4 Hz.
  useEffect(() => {
    const iv = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(iv);
  }, []);

  // Engine event handlers.
  useEffect(() => {
    tracker.onWarning = (m) => log('warning', 'face', m);
    transformer.onError = (m) => log('error', 'transform', m);
    voice.onLevel = (i, o) => setLevels({ in: i, out: o });
    voice.onError = (m) => log('error', 'voice', m);
  }, [tracker, transformer, voice, log]);

  // Initialize facial tracking when the camera starts.
  useEffect(() => {
    if (!camera.active) return;

    let cancelled = false;

    (async () => {
      try {
        const video = camVideoRef.current;

        if (!video) {
          throw new Error('Camera video element is unavailable.');
        }

        tracker.attach(video);

        if (!tracker.ready) {
          log(
            'info',
            'face',
            'Loading face tracking model (~4 MB, on-device)...'
          );
          await tracker.init();
        }

        if (cancelled) return;

        tracker.start();

        log(
          'success',
          'face',
          'Face tracking active — landmarks, expressions, head pose'
        );

        transformer.setBackdrop(video, camera.stream);
      } catch (err) {
        if (!cancelled) {
          log(
            'error',
            'face',
            `Model load failed: ${
              err instanceof Error ? err.message : 'unknown'
            }`
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      tracker.stop();
    };
  }, [camera.active, camera.stream, tracker, transformer, log]);

  // Dispose engines when the application unmounts.
  useEffect(() => {
    return () => {
      tracker.dispose();
      transformer.dispose();
    };
  }, [tracker, transformer]);

  // Start Phantom face transformation.
  const startTransform = useCallback(() => {
    if (!transformer.loaded) {
      log('warning', 'transform', 'Load a reference image first.');
      return;
    }

    if (!camera.active || !tracker.ready) {
      log(
        'warning',
        'transform',
        'Start the camera and wait for facial tracking first.'
      );
      return;
    }

    if (!tracker.snapshot()) {
      log(
        'warning',
        'transform',
        'No face detected yet. Position your face in the camera.'
      );
      return;
    }

    const canvas = outCanvasRef.current;

    if (!canvas) {
      log('error', 'transform', 'Phantom output canvas is unavailable.');
      return;
    }

    transformer.setTrackerSource(() => tracker.snapshot());
    transformer.attach(canvas);
    transformer.setBackdrop(camVideoRef.current, camera.stream);
    transformer.mirrored = true;
    transformer.start();

    setTransformOn(true);

    log(
      'success',
      'transform',
      'Phantom output started — mesh-warp prototype.'
    );
  }, [transformer, tracker, camera.active, camera.stream, log]);

  // Stop Phantom face transformation.
  const stopTransform = useCallback(() => {
    transformer.stop();
    setTransformOn(false);
    log('info', 'transform', 'Phantom output stopped.');
  }, [transformer, log]);

  // Handle reference image uploads and removal.
  const handleReference = useCallback(
    async (dataUrl: string | null) => {
      setReferenceUrl(dataUrl);
      setRefReady(false);

      if (!dataUrl) {
        if (transformer.active) {
          stopTransform();
        }

        transformer.clearReference();
        log('info', 'reference', 'Reference cleared.');
        return;
      }

      try {
        log(
          'info',
          'reference',
          'Analysing reference face (local, on-device)...'
        );

        await transformer.loadReference(dataUrl, log);

        setRefReady(true);

        log(
          'success',
          'reference',
          'Reference loaded. Ready to start Phantom output.'
        );
      } catch (err) {
        log(
          'error',
          'reference',
          err instanceof Error
            ? err.message
            : 'Could not use reference image.'
        );
      }
    },
    [transformer, stopTransform, log]
  );

  // Start or stop voice processing.
  const toggleVoice = useCallback(async () => {
    if (voice.active) {
      await voice.stop(log);
      setMonitorOn(false);
    } else {
      try {
        await voice.start(log);
      } catch {
        // The voice engine logs its own errors.
      }
    }
  }, [voice, log]);

  // Toggle live voice monitoring.
  const toggleMonitor = useCallback(() => {
    const next = !monitorOn;
    voice.setMonitoring(next, log);
    setMonitorOn(next);
  }, [voice, monitorOn, log]);

  const snapshot = tracker.snapshot();
  const blend = snapshot?.blendshapes ?? {};
  const get = (k: string) => Math.round((blend[k] ?? 0) * 100);
  const pose = snapshot?.pose;

  // System status indicators.
  const statuses: StatusItem[] = [
    camera.active
      ? {
          label: 'Camera',
          state: 'active',
          detail: `${camera.resolution} @ ${camera.fps} fps`,
        }
      : camera.error
        ? { label: 'Camera', state: 'error', detail: 'start error' }
        : { label: 'Camera', state: 'idle' },

    voice.active
      ? {
          label: 'Microphone (voice)',
          state: 'active',
          detail: `latency ~${voice.latencyMs} ms`,
        }
      : { label: 'Microphone (voice)', state: 'idle' },

    camera.active
      ? tracker.ready
        ? snapshot
          ? {
              label: 'Face tracking',
              state: 'active',
              detail: `${snapshot.inferenceFps} infer fps · conf ${Math.round(
                snapshot.confidence * 100
              )}%`,
            }
          : {
              label: 'Face tracking',
              state: 'loading',
              detail: 'searching for face...',
            }
        : {
            label: 'Face tracking',
            state: 'loading',
            detail: 'loading model...',
          }
      : { label: 'Face tracking', state: 'idle' },

    transformOn && refReady
      ? {
          label: 'Face transformation',
          state: 'active',
          detail: `${transformer.renderFps} render fps`,
        }
      : refReady
        ? {
            label: 'Face transformation',
            state: 'idle',
            detail: 'reference ready — not started',
          }
        : {
            label: 'Face transformation',
            state: 'idle',
            detail: 'no reference',
          },

    voice.active
      ? {
          label: 'Voice conversion',
          state: 'active',
          detail: `${semis > 0 ? '+' : ''}${semis} semitones`,
        }
      : { label: 'Voice conversion', state: 'idle', detail: 'off' },

    {
      label: 'Android link',
      state: 'idle',
      detail: 'postponed — needs hardware',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Original camera and Phantom output panels. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <VideoPanel
          title="1 · Original camera"
          mode="video"
          stream={camera.stream}
          mirrored
          active={camera.active}
          videoRef={camVideoRef}
          statusLabel={
            camera.active
              ? `${camera.resolution} · ${camera.fps} fps`
              : camera.error
                ? 'error'
                : 'off'
          }
          statusTone={
            camera.active
              ? 'good'
              : camera.error
                ? 'warn'
                : 'neutral'
          }
          emptyText={
            camera.error ??
            'Camera is off. Start it to feed the tracking and transformation engines. All processing stays on this device.'
          }
        />

        <VideoPanel
          title="2 · Phantom output"
          mode="canvas"
          canvasRef={outCanvasRef}
          active={transformOn && refReady}
          statusLabel={
            transformOn && refReady
              ? `${transformer.renderFps} fps`
              : refReady
                ? 'ready'
                : 'no reference'
          }
          statusTone={
            transformOn && refReady ? 'good' : 'neutral'
          }
          emptyIcon="wand"
          emptyText={
            refReady
              ? 'Reference loaded. Press Start Phantom Output below to begin transformation.'
              : 'Upload a reference image, then start Phantom Output. This panel displays the transformed face, never the raw camera feed.'
          }
          badge={`PROTO · ${STATUS_TEXT.prototype}`}
        />
      </div>

      {/* Camera, Phantom and voice controls. */}
      <div className="flex flex-wrap items-center gap-2.5">
        {camera.active ? (
          <button
            onClick={() => {
              log('info', 'camera', 'Stopping camera.');

              if (transformer.active) {
                stopTransform();
              }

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

        {transformOn ? (
          <button
            onClick={stopTransform}
            className="flex items-center gap-2 rounded-xl bg-rose-500/15 px-4 py-2.5 text-[13px] font-semibold text-rose-400 ring-1 ring-rose-500/30 transition-colors hover:bg-rose-500/25"
          >
            Stop Phantom
          </button>
        ) : (
          <button
            onClick={startTransform}
            disabled={
              !refReady ||
              !camera.active ||
              !tracker.ready ||
              !snapshot
            }
            className="flex items-center gap-2 rounded-xl bg-teal-400 px-4 py-2.5 text-[13px] font-semibold text-teal-950 transition-colors hover:bg-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Start Phantom Output
          </button>
        )}

        {voice.active ? (
          <button
            onClick={toggleVoice}
            className="flex items-center gap-2 rounded-xl bg-rose-500/15 px-4 py-2.5 text-[13px] font-semibold text-rose-400 ring-1 ring-rose-500/30 transition-colors hover:bg-rose-500/25"
          >
            <MicOff size={15} /> Stop voice
          </button>
        ) : (
          <button
            onClick={toggleVoice}
            className="flex items-center gap-2 rounded-xl bg-teal-400/15 px-4 py-2.5 text-[13px] font-semibold text-teal-300 ring-1 ring-teal-400/30 transition-colors hover:bg-teal-400/25"
          >
            <Mic size={15} /> Start voice
          </button>
        )}
      </div>

      {/* Live facial tracking information. */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-zinc-400">
          Facial tracking (live)
        </h2>

        {camera.active && snapshot ? (
          <>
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

            {pose && (
              <p className="mt-2 font-mono text-[11px] text-zinc-500">
                head pose — yaw {pose.yaw.toFixed(0)}° · pitch{' '}
                {pose.pitch.toFixed(0)}° · roll {pose.roll.toFixed(0)}°
              </p>
            )}
          </>
        ) : (
          <p className="text-[12px] text-zinc-500">
            {camera.active
              ? 'Searching for a face...'
              : 'Start the camera to begin tracking.'}
          </p>
        )}
      </section>

      {/* Reference image uploader. */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-zinc-400">
          Reference image
        </h2>

        <ReferenceUploader
          referenceUrl={referenceUrl}
          onChange={handleReference}
          log={log}
        />
      </section>

      {/* Voice processing controls. */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h2 className="mb-1 text-[13px] font-semibold uppercase tracking-wider text-zinc-400">
          Voice processing
        </h2>

        <p className="mb-3 font-mono text-[10px] text-amber-300/80">
          PROTOTYPE — real-time DSP pitch + formant engine. Not neural voice
          conversion. Not TTS.
        </p>

        <div className="mb-3 flex items-center gap-2">
          <span className="w-10 font-mono text-[11px] text-zinc-500">
            in
          </span>

          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-teal-400/70 transition-[width] duration-75"
              style={{ width: `${levels.in * 100}%` }}
            />
          </div>

          <span className="w-10 font-mono text-[11px] text-zinc-500">
            out
          </span>

          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-teal-400/70 transition-[width] duration-75"
              style={{ width: `${levels.out * 100}%` }}
            />
          </div>
        </div>

        <label className="mb-3 block">
          <span className="font-mono text-[11px] text-zinc-500">
            Pitch shift: {semis > 0 ? '+' : ''}
            {semis} semitones
          </span>

          <input
            type="range"
            min={-8}
            max={8}
            step={1}
            value={semis}
            disabled={!voice.active}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSemis(v);
              voice.setParams({ semitones: v });
            }}
            className="mt-1 w-full accent-teal-400"
          />
        </label>

        <label className="mb-3 block">
          <span className="font-mono text-[11px] text-zinc-500">
            Resonance (vocal tract character):{' '}
            {resonance > 0 ? '+' : ''}
            {resonance} dB
          </span>

          <input
            type="range"
            min={-6}
            max={9}
            step={0.5}
            value={resonance}
            disabled={!voice.active}
            onChange={(e) => {
              const v = Number(e.target.value);
              setResonance(v);
              voice.setParams({ resonanceDb: v });
            }}
            className="mt-1 w-full accent-teal-400"
          />
        </label>

        <button
          onClick={toggleMonitor}
          disabled={!voice.active}
          className={`rounded-xl border px-3.5 py-2 text-[12px] font-medium transition-colors disabled:opacity-40 ${
            monitorOn
              ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
              : 'border-white/10 text-zinc-300 hover:bg-white/5'
          }`}
        >
          {monitorOn
            ? 'Monitoring ON — headphones advised'
            : 'Live monitoring off'}
        </button>
      </section>

      {/* System status and implementation report. */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-zinc-400">
          System status
        </h2>

        <StatusGrid items={statuses} />

        <div className="mt-4 space-y-1.5">
          <StatusBadge
            status="implemented"
            label="Camera preview, permissions, face tracking (478 landmarks, 52 expressions, head pose)"
          />

          <StatusBadge
            status="prototype"
            label="Face transformation — mesh-warp of reference photo, driven by live landmarks"
          />

          <StatusBadge
            status="prototype"
            label="Voice conversion — DSP pitch/formant shift of live speech"
          />

          <StatusBadge
            status="not-implemented"
            label="Neural face reenactment (LivePortrait-class) — needs desktop-class processing"
          />

          <StatusBadge
            status="not-implemented"
            label="Neural voice conversion (RVC-class) — needs desktop-class processing"
          />

          <StatusBadge
            status="not-implemented"
            label="Android link, transmission, WhatsApp/Discord output (postponed)"
          />
        </div>
      </section>

      <LogConsole entries={entries} onClear={clear} />

      <p className="text-center text-[11px] leading-relaxed text-zinc-600">
        Transformed output must always be disclosed to the people you call.
        Covert impersonation is not supported.
      </p>
    </div>
  );
}
