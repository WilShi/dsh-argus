/** Shared host types for dsh-pulse. */
export class OpError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'OpError' }
}
export interface EngineInfo { path: string | null; running: boolean; version: string | null; platform: string; arch: string }
export interface PulseStatus { engine: EngineInfo }
