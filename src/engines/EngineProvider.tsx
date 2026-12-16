import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { FaceTrackerEngine } from './faceTrackerEngine';
import { FaceTransformerEngine } from './faceTransformerEngine';
import { VoiceEngine } from './voiceEngine';

const tracker = new FaceTrackerEngine();
const transformer = new FaceTransformerEngine();
const voice = new VoiceEngine();

export interface EngineContextValue {
  tracker: FaceTrackerEngine;
  transformer: FaceTransformerEngine;
  voice: VoiceEngine;
}

const EngineContext = createContext<EngineContextValue | null>(null);

export function EngineProvider({ children }: { children: ReactNode }) {
  const value = useMemo(
    () => ({ tracker, transformer, voice }),
    []
  );
  return <EngineContext.Provider value={value}>{children}</EngineContext.Provider>;
}

export function useEngines(): EngineContextValue {
  const ctx = useContext(EngineContext);
  if (!ctx) throw new Error('useEngines must be used inside EngineProvider');
  return ctx;
}
