import { describe, expect, it } from 'vitest'
import { cachedShellEnv, parseShellEnv, withShellGaps } from '../adapters/user-shell-env'
import { signingHint } from '../adapters/mobile-build'

describe('the person\'s shell environment for mobile builds', () => {
  it('reads env -0 between the sentinels, ignoring profile noise and shell bookkeeping', () => {
    const out = 'Welcome back!\n__SPECRAILS_SHELL_ENV_BEGIN__APP_KEYSTORE=/Users/me/keys/debug.jks\0MULTI=a\nb\0PWD=/tmp\0SHLVL=2\0_=/usr/bin/env\0__SPECRAILS_SHELL_ENV_END__'
    expect(parseShellEnv(out)).toEqual({ APP_KEYSTORE: '/Users/me/keys/debug.jks', MULTI: 'a\nb' })
    expect(parseShellEnv('no sentinels')).toEqual({})
  })

  it('only fills what the server lacks: its own values win', () => {
    const env = withShellGaps({ PATH: '/server/bin', EMPTY: '' }, { PATH: '/shell/bin', EMPTY: 'x', KEYSTORE: '/k.jks' })
    expect(env).toEqual({ PATH: '/server/bin', EMPTY: 'x', KEYSTORE: '/k.jks' })
  })

  it('runs one shell for concurrent builds and keeps it for a while, a failed read only briefly', async () => {
    let calls = 0
    let now = 0
    const reader = cachedShellEnv(async () => { calls++; return calls === 1 ? {} : { A: '1' } }, () => now)
    await Promise.all([reader(), reader()])
    expect(calls).toBe(1)
    now += 61_000
    expect(await reader()).toEqual({ A: '1' })
    now += 5 * 60_000
    await reader()
    expect(calls).toBe(2)
  })

  it('explains a keystore path that came out empty', () => {
    expect(signingHint(["Keystore file '/repo/shopAndroidApp/shopAndroidApp' not found for signing config 'debug'."])).toMatch(/"debug" signing config reads its keystore path.*environment variable/)
    expect(signingHint(['Something else'])).toBe('')
  })
})
