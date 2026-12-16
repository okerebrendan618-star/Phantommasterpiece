export interface CameraState {
  stream: MediaStream | null;
  active: boolean;
  error: string | null;
  resolution: string;
  fps: number;
}

export interface TrackSummary {
  width: number;
  height: number;
  frameRate: number;
}

export interface Landmark {
  x: number;
  y: number;
}

export interface FaceFrame {
  /** Normalized landmarks in [0..1] space of the video frame. */
  landmarks: Landmark[];
  blendshapes: Record<string, number>;
}

export interface FaceTrackerState {
  supported: boolean;
  loading: boolean;
  faceDetected: boolean;
  fps: number;
  error: string | null;
  lastFrame: FaceFrame | null;
}

export type TrackerDispose = () => void;
