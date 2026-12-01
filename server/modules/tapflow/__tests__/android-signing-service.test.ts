import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAndroidSigningService } from '../adapters/android-signing-service'
import { projectFilesAt } from '../adapters/mobile-build'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

const SCRIPT = 'plugins { id("com.android.application") }\nandroid { signingConfigs { getByName("debug") {\n storeFile = file(read("signing.store.file", "${rootDir}/keystore.properties"))\n storePassword = read("signing.store.password", "${rootDir}/keystore.properties")\n keyAlias = read("signing.key.alias", "${rootDir}/keystore.properties")\n keyPassword = read("signing.key.password", "${rootDir}/keystore.properties")\n} } }\n'

function project(more: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-')); dirs.push(root)
  for (const [file, text] of Object.entries({ 'settings.gradle.kts': '', 'app/build.gradle.kts': SCRIPT, ...more })) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  return root
}

const service = (over: { ignored?: boolean; keytool?: { code: number | null; out: string } } = {}) => {
  const keytool = vi.fn(async () => over.keytool ?? { code: 0, out: 'androiddebugkey, PrivateKeyEntry' })
  return { keytool, ...createAndroidSigningService({ files: projectFilesAt, ignored: async () => over.ignored !== false, keytool }) }
}

describe('[spec:android-signing-diagnosis/guided-signing-setup] setting up signing from a failed run', () => {
  it('checks the keystore, then writes the file the build reads, in the working copy and the checkout, for the owner only', async () => {
    const checkout = project()
    const worktree = project()
    const keystore = path.join(checkout, 'team.keystore'); fs.writeFileSync(keystore, 'ks')
    const s = service()
    const result = await s.setup(worktree, checkout, { keystorePath: keystore, storePassword: 'p a=ss', keyAlias: ' team ', keyPassword: '' })
    expect(result).toEqual({ ok: true, files: [path.join(worktree, 'keystore.properties'), path.join(checkout, 'keystore.properties')] })
    expect(s.keytool).toHaveBeenCalledWith(keystore, 'team', 'p a=ss')
    for (const root of [worktree, checkout]) {
      expect(fs.readFileSync(path.join(root, 'keystore.properties'), 'utf8')).toBe(`signing.store.file=${keystore}\nsigning.store.password=p a=ss\nsigning.key.alias=team\nsigning.key.password=p a=ss\n`)
      expect(fs.statSync(path.join(root, 'keystore.properties')).mode & 0o777).toBe(0o600)
    }
    // It is there now: a second setup changes nothing.
    expect(await s.setup(worktree, checkout, { keystorePath: keystore, storePassword: 'other', keyAlias: 'team', keyPassword: '' })).toMatchObject({ ok: false, status: 409, code: 'file_exists' })
  })

  it('writes nothing for a keystore that does not open, a missing alias, or a file git does not ignore, and no answer carries a value', async () => {
    const root = project()
    const keystore = path.join(root, 'team.keystore'); fs.writeFileSync(keystore, 'ks')
    const values = { keystorePath: keystore, storePassword: 'hunter2-secret', keyAlias: 'team-alias', keyPassword: 'key-secret' }
    const answers = [
      await service({ keytool: { code: 1, out: 'keytool error: java.io.IOException: keystore password was incorrect' } }).setup(root, null, values),
      await service({ keytool: { code: 1, out: 'keytool error: java.lang.Exception: Alias <team-alias> does not exist' } }).setup(root, null, values),
      await service({ keytool: { code: 1, out: 'keytool error: Unrecognized keystore format' } }).setup(root, null, values),
      await service({ keytool: { code: null, out: '' } }).setup(root, null, values),
      await service({ ignored: false }).setup(root, null, values),
      await service().setup(root, null, { ...values, keystorePath: 'relative.keystore' }),
      await service().setup(root, null, { ...values, keystorePath: path.join(root, 'nope.keystore') }),
      await service().setup(root, null, { ...values, keyAlias: '' }),
      await service().setup(root, null, { ...values, storePassword: 'two\nlines' }),
    ]
    expect(answers.map((answer) => (answer.ok ? 'ok' : answer.code))).toEqual(['wrong_password', 'alias_not_found', 'keystore_unreadable', 'keytool_unavailable', 'not_ignored', 'keystore_path', 'keystore_missing', 'missing_values', 'invalid_value'])
    expect(JSON.stringify(answers)).not.toMatch(/hunter2-secret|key-secret|team-alias|two/)
    expect(fs.existsSync(path.join(root, 'keystore.properties'))).toBe(false)
    // A project whose script names no file, and a working copy that is gone.
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-')); dirs.push(plain)
    expect(await service().setup(plain, null, values)).toMatchObject({ ok: false, code: 'no_signing_file' })
    expect(await service().setup(path.join(plain, 'gone'), null, values)).toMatchObject({ ok: false, code: 'working_copy_gone' })
  })

  it('[spec:android-signing-diagnosis/signing-in-other-working-copies] gives a worktree the checkout\'s signing file when it lacks it and git ignores it', async () => {
    const checkout = project({ 'keystore.properties': 'signing.store.file=/k\n' })
    const worktree = project()
    expect(await service().carry(checkout, worktree)).toBe('keystore.properties')
    expect(fs.readFileSync(path.join(worktree, 'keystore.properties'), 'utf8')).toBe('signing.store.file=/k\n')
    expect(fs.statSync(path.join(worktree, 'keystore.properties')).mode & 0o777).toBe(0o600)
    // Already there, the checkout itself, a checkout without it, or a file git would commit: nothing.
    expect(await service().carry(checkout, worktree)).toBeNull()
    expect(await service().carry(checkout, checkout)).toBeNull()
    expect(await service().carry(project(), project())).toBeNull()
    const tracked = project()
    expect(await service({ ignored: false }).carry(checkout, tracked)).toBeNull()
    expect(fs.existsSync(path.join(tracked, 'keystore.properties'))).toBe(false)
  })
})
