/** Maps the bridge's documented refusal strings to stable codes.
 * Source: Argus docs/guide/settings/ai-access.md (v0.8.0). */
import type { EngineState } from './types.ts'

const TABLE: Array<[string, EngineState]> = [
  ['Argus is not running.', 'not-running'],
  ['AI access is turned off in Argus.', 'access-off'],
  ['Argus is busy answering another request.', 'busy'],
  ['Argus did not answer: it answers only programs of the same Windows user that are not sandboxed.', 'identity'],
  ['Argus answered in a form this program cannot read.', 'version-mismatch'],
  ['Argus has not taken its first sample yet.', 'warming-up'],
]

export function mapRefusal(text: string): EngineState {
  for (const [prefix, state] of TABLE) {
    if (text.includes(prefix)) return state
  }
  return 'unknown'
}

/** One guidance key per state; the client owns the localized copy. */
export const GUIDANCE_KEY: Record<EngineState, string> = {
  'ok': 'guideOk',
  'not-running': 'guideNotRunning',
  'access-off': 'guideAccessOff',
  'busy': 'guideBusy',
  'identity': 'guideIdentity',
  'version-mismatch': 'guideVersionMismatch',
  'warming-up': 'guideWarmingUp',
  'unknown': 'guideUnknown',
  'unsupported': 'guideUnsupported',
  'not-installed': 'guideNotInstalled',
}
