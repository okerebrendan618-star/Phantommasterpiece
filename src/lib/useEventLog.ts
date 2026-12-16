import { useCallback, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type LogLevel = 'info' | 'success' | 'warning' | 'error';

export interface LogEntry {
  id: string;
  level: LogLevel;
  source: string;
  message: string;
  time: Date;
  synced: boolean;
}

const MAX_LOG = 200;

function sessionId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useEventLog() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const idRef = useRef(0);
  const sessionRef = useRef(sessionId());

  const log = useCallback(
    (level: LogLevel, source: string, message: string) => {
      idRef.current += 1;
      const entry: LogEntry = {
        id: `${idRef.current}`,
        level,
        source,
        message,
        time: new Date(),
        synced: false,
      };
      setEntries((prev) => {
        const next = [...prev, entry];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });

      void (async () => {
        const { error } = await supabase.from('diagnostics_events').insert({
        session_id: sessionRef.current,
        level,
        source,
        message,
      });
      if (error) {
        // Local log stays fully functional even if persistence fails.
        setEntries((prev) =>
          prev.map((e) => (e.id === entry.id ? { ...e, synced: false } : e))
        );
      } else {
        setEntries((prev) =>
          prev.map((e) => (e.id === entry.id ? { ...e, synced: true } : e))
        );
      }
      })();
    },
    []
  );

  const clear = useCallback(() => setEntries([]), []);

  return useMemo(() => ({ entries, log, clear, sessionId: sessionRef.current }), [
    entries,
    log,
    clear,
  ]);
}
