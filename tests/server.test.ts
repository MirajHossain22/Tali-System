// How the app talks to the server: time limits, which errors are recorded, and no secret key in the app.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfigEnv, UserConfig } from 'vite'
import config from '../vite.config'

describe('requests', () => {
  const calls: string[] = []
  let answer: (init: RequestInit) => Promise<Response>
  let app: typeof import('../src/lib/supabase')
  const sent = (part: string) => calls.filter((url) => url.includes(part)).length

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.stubEnv('VITE_SUPABASE_URL', 'http://server.test')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'sb_publishable_test')
    vi.stubGlobal('window', { location: { hash: '#/sales' } })
    vi.stubGlobal('fetch', (url: string | URL, init: RequestInit) => {
      calls.push(String(url))
      return answer(init)
    })
    calls.length = 0
    answer = async () => Response.json(null)
    vi.resetModules()
    app = await import('../src/lib/supabase')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('stops waiting after 20 seconds, for a read and for a save, and does not repeat by itself', async () => {
    answer = ({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)))
    const read = app.db().from('sale_list').select('*').then((r) => r.error)
    const save = app.db().rpc('post_entry', {}).then((r) => r.error)
    await vi.advanceTimersByTimeAsync(19_000)
    expect([sent('sale_list'), sent('post_entry')]).toEqual([1, 1])
    await vi.advanceTimersByTimeAsync(60_000)
    for (const error of [await read, await save]) {
      expect(app.errorText(error)).toBe('The server did not answer in time')
      expect(error!.code).toBe('') // so a save says "Not confirmed" and not "Not saved"
    }
    expect([sent('sale_list'), sent('post_entry')]).toEqual([1, 1])
  })

  it.each<[string, unknown, string, number]>([
    ['a rule of ours', { code: 'P0001', message: 'Only 3 kg in stock' }, 'Only 3 kg in stock', 0],
    ['a name in use', { code: '23505', message: 'duplicate key value violates "people_name_key"' }, 'This name is already used', 0],
    ['no connection', { code: '', message: 'TypeError: Failed to fetch' }, 'No connection to the server', 0],
    ['a message of a form', new Error('Use at least 10 characters'), 'Use at least 10 characters', 0],
    ['too many sign-ins', { name: 'AuthApiError', code: 'over_request_rate_limit', message: 'Request rate limit reached' }, 'Too many tries. Wait five minutes, then try again', 0],
    ['a slow database', { code: '57014', message: 'canceling statement due to statement timeout' }, 'canceling statement due to statement timeout', 1],
    ['a missing function', { code: 'PGRST202', message: 'Could not find the function' }, 'Could not find the function', 1],
    ['a bug', new TypeError('x is undefined'), 'x is undefined', 1],
  ])('handles %s', async (_, error, text, recorded) => {
    expect(app.errorText(error)).toBe(text)
    expect(app.errorText(error)).toBe(text) // pressing Retry records nothing new
    await vi.advanceTimersByTimeAsync(0)
    expect(sent('report_app_error')).toBe(recorded)
  })
})

describe('build', () => {
  afterEach(() => vi.unstubAllEnvs())
  const settings = config as (env: ConfigEnv) => UserConfig
  const production: ConfigEnv = { command: 'build', mode: 'production' }

  it('refuses a secret key, new or old, and accepts the publishable one', () => {
    const old = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`
    for (const key of ['sb_secret_abc', old('service_role')]) {
      vi.stubEnv('VITE_SUPABASE_ANON_KEY', key)
      expect(() => settings(production)).toThrow('VITE_SUPABASE_ANON_KEY holds a secret key')
    }
    for (const key of ['sb_publishable_abc', old('anon')]) {
      vi.stubEnv('VITE_SUPABASE_ANON_KEY', key)
      expect(settings(production).plugins).toBeDefined()
    }
  })
})
