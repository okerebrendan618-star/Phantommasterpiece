import { useCallback, useMemo, useRef, useState } from 'react';

export type LogLevel = 'info' | 'success' | 'warning' | 'error';

export interface LogEntry {
  id: string;
  level: LogLevel;
  source: string;
  message: string;
  time: Date;
}

const MAX_LOG = 200;
const STORAGE_KEY = 'phantom_diagnostics_log';

interface StoredEntry {
  id: string;
  level: LogLevel;
  source: string;
  message: string;
  time: string;
}

function loadStored(): LogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: StoredEntry[] = JSON.parse(raw);
    return parsed.slice(-MAX_LOG).map((e) => ({ ...e, time: new Date(e.time) }));
  } catch {
    return [];
  }
}

function persist(entries: LogEntry[]) {
  try {
    const stored: StoredEntry[] = entries.slice(-MAX_LOG).map((e) => ({
      id: e.id,
      level: e.level,
      source: e.source,
      message: e.message,
      time: e.time.toISOString(),
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage unavailable or full — the in-memory log keeps working.
  }
}

export function useEventLog() {
  const [entries, setEntries] = useState<LogEntry[]>(loadStored);
  const idRef = useRef(0);

  const log = useCallback(
    (level: LogLevel, source: string, message: string) => {
      idRef.current += 1;
      const entry: LogEntry = {
        id: `${Date.now()}-${idRef.current}`,
        level,
        source,
        message,
        time: new Date(),
      };
      setEntries((prev) => {
        const next = [...prev, entry];
        const trimmed = next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        persist(trimmed);
        return trimmed;
      });
    },
    []
  );

  const clear = useCallback(() => {
    setEntries([]);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  return useMemo(() => ({ entries, log, clear }), [entries, log, clear]);
}
