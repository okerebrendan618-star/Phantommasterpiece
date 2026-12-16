import type { LogEntry } from '@/lib/useEventLog';

const LEVEL_STYLE: Record<LogEntry['level'], string> = {
  info: 'text-zinc-400',
  success: 'text-teal-400',
  warning: 'text-amber-400',
  error: 'text-rose-400',
};

function timeStr(d: Date): string {
  return d.toLocaleTimeString([], { hour12: false });
}

export function LogConsole({
  entries,
  onClear,
}: {
  entries: LogEntry[];
  onClear: () => void;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
          Diagnostics log
        </span>
        <button
          onClick={onClear}
          className="rounded-md px-2 py-1 font-mono text-[11px] text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-300"
        >
          clear
        </button>
      </div>
      <div className="h-44 overflow-y-auto rounded-xl border border-white/5 bg-black/40 p-3">
        {entries.length === 0 ? (
          <p className="font-mono text-[12px] text-zinc-600">Waiting for events…</p>
        ) : (
          <ul className="space-y-1">
            {entries.map((e) => (
              <li key={e.id} className="font-mono text-[12px] leading-relaxed">
                <span className="text-zinc-600">{timeStr(e.time)}</span>{' '}
                <span className={LEVEL_STYLE[e.level]}>[{e.source}]</span>{' '}
                <span className="text-zinc-300">{e.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
