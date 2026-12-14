/** Same-origin fetch client for the host panel API. */
export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'ApiError' }
}

const BASE = '/pulse-plugin/api'

async function handle(res: Response): Promise<any> {
  let value: any = null
  try { value = await res.json() } catch { /* non-JSON */ }
  if (!res.ok) {
    const code = value?.error?.code ?? 'http-' + res.status
    const message = value?.error?.message ?? res.statusText
    throw new ApiError(code, message)
  }
  return value
}

export function get(path: string, params?: Record<string, string | number | undefined>): Promise<any> {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') q.set(k, String(v))
  const qs = q.toString()
  return fetch(BASE + path + (qs ? '?' + qs : ''), { credentials: 'same-origin' }).then(handle)
}

export function post(path: string, body: unknown): Promise<any> {
  return fetch(BASE + path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }).then(handle)
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.code + ': ' + e.message
  return e instanceof Error ? e.message : String(e)
}
