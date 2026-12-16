import { Ghost } from 'lucide-react';

interface BrandProps {
  milestone: string;
}

export function Brand({ milestone }: BrandProps) {
  return (
    <header className="flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-400/10 ring-1 ring-teal-400/30">
          <Ghost size={18} className="text-teal-400" />
        </div>
        <div>
          <h1 className="text-[17px] font-bold leading-tight tracking-tight">
            PHANTOM <span className="text-teal-400">BY BRENDAN</span>
          </h1>
          <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            Real-time face &amp; voice transformation
          </p>
        </div>
      </div>
      <span className="rounded-full border border-white/10 px-2.5 py-1 font-mono text-[10px] text-zinc-500">
        {milestone}
      </span>
    </header>
  );
}
