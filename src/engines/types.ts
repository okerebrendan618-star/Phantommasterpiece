export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface HeadPose {
  /** degrees, positive = turning right */
  yaw: number;
  /** degrees, positive = looking up */
  pitch: number;
  /** degrees, positive = tilting right */
  roll: number;
}

export interface TrackedFaceFrame {
  /** 478 normalized landmarks (0..1 video space). */
  landmarks: Point3[];
  /** 52 ARKit-style blendshape scores, 0..1, smoothed. */
  blendshapes: Record<string, number>;
  pose: HeadPose;
  /** 0..1 heuristic tracking confidence (presence + landmark stability). */
  confidence: number;
  /** model inference frames per second (not camera fps) */
  inferenceFps: number;
  timestamp: number;
}

export type LogFn = (
  level: 'info' | 'success' | 'warning' | 'error',
  source: string,
  message: string
) => void;

export type ModuleStatus = 'implemented' | 'prototype' | 'experimental' | 'not-implemented' | 'hardware-dependent';
