interface StatusItem {
  label: string;
  state: 'idle' | 'active' | 'loading' | 'error';
  detail?: string;
}

const STATE_STYLES: Record<StatusItem['state'], string> = {
  idle: 'text-zinc-500',
  loading: 'text-amber-400',
  active: 'text-teal-400',
  error: 'text-rose-400',
};

const DOT_STYLES: Record<StatusItem['state'], string> = {
  idle: 'bg-zinc-600',
  loading: 'bg-amber-400 animate-pulse-soft',
  active: 'bg-teal-400',
  error: 'bg-rose-400',
};

export function StatusGrid({ items }: { items: StatusItem[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="flex items-start gap-2.5">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT_STYLES[item.state]}`} />
          <div className="min-w-0">
            <div className={`text-[13px] font-medium leading-tight ${STATE_STYLES[item.state]}`}>
              {item.label}
            </div>
            {item.detail && (
              <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">{item.detail}</div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export type { StatusItem };
