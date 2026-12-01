/**
 * Android signing a person configures from a failed run (OpenSpec change `explain-missing-android-signing-file`):
 * the properties file the project's build script reads is written from a form, after `keytool` confirmed the
 * keystore, and the checkout's file reaches the other working copies a run builds.
 *
 * The values (a keystore path, an alias, two passwords) go from the request to `keytool`'s environment and to the
 * file, mode 0600, that git ignores. They are never logged, stored or returned, and no error carries one.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { detectMobileApps, type ProjectFiles } from '../mobile-project'
import { propertiesLine, readSigningSetup, SIGNING_ROLES, type AndroidSigningSetup, type SigningRole } from '../android-signing'
import { userShellEnv, withShellGaps } from './user-shell-env'

export interface SigningValues { keystorePath: string; storePassword: string; keyAlias: string; keyPassword: string }
export type SigningSetupResult =
  | { ok: true; files: string[] }
  | { ok: false; status: number; code: string; error: string }

export interface SigningServiceDeps {
  files: (root: string) => ProjectFiles
  /** Whether git ignores `file` (relative) in the repository at `root`. */
  ignored?: (root: string, file: string) => Promise<boolean>
  /** `keytool -list` for one alias, the store password in the environment; its exit code and output. */
  keytool?: (keystore: string, alias: string, storePassword: string) => Promise<{ code: number | null; out: string }>
}

const gitIgnores = (root: string, file: string) => new Promise<boolean>((resolve) => {
  execFile('git', ['-C', root, 'check-ignore', '-q', '--', file], { timeout: 10_000 }, (err) => resolve(!err))
})

/** The JDK of the person's shell when it names one, else the Mac's own `keytool`. The password never is an argument. */
async function keytoolList(keystore: string, alias: string, storePassword: string): Promise<{ code: number | null; out: string }> {
  const env = { ...withShellGaps(process.env, await userShellEnv()), SPECRAILS_STOREPASS: storePassword, LC_ALL: 'C' }
  return new Promise((resolve) => {
    execFile('/bin/sh', ['-c', '"${JAVA_HOME:+$JAVA_HOME/bin/}keytool" "$@" 2>&1', 'keytool', '-list', '-keystore', keystore, '-storepass:env', 'SPECRAILS_STOREPASS', '-alias', alias],
      { env, timeout: 30_000, maxBuffer: 256 * 1024 }, (err, stdout) => resolve({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0, out: String(stdout ?? '') }))
  })
}

/** The Android signing setup of a working copy: what its build script reads for the debug config, or null. */
export function signingSetupAt(files: ProjectFiles, config = 'debug'): AndroidSigningSetup | null {
  const app = detectMobileApps(files).find((candidate) => candidate.platform === 'android' && candidate.stack !== 'flutter')
  return app ? readSigningSetup(files, app.root, app.gradleModule ?? 'app', config) : null
}

const refuse = (status: number, code: string, error: string): SigningSetupResult => ({ ok: false, status, code, error })

export function createAndroidSigningService(deps: SigningServiceDeps) {
  const ignored = deps.ignored ?? gitIgnores
  const keytool = deps.keytool ?? keytoolList

  return {
    /**
     * Writes the signing properties file of the run's working copy (and of the checkout, when it is another
     * folder that reads the same file) from the person's values.
     */
    async setup(workingCopy: string, checkout: string | null, values: SigningValues, config = 'debug'): Promise<SigningSetupResult> {
      if (!fs.existsSync(workingCopy)) return refuse(409, 'working_copy_gone', 'The code of this run is no longer on this Mac. Run the test again, then set up signing.')
      const setup = signingSetupAt(deps.files(workingCopy), config)
      const storeKey = setup?.keys.find((key) => key.role === 'storeFile')
      if (!setup || !storeKey) return refuse(409, 'no_signing_file', 'The build script of this project names no properties file for its signing; add what it reads by hand.')
      if (setup.exists) return refuse(409, 'file_exists', `${setup.file} already exists. Specrails does not change it: correct it by hand.`)

      const keystore = values.keystorePath.trim().replace(/^~(?=\/)/, process.env.HOME ?? '~')
      if (!path.isAbsolute(keystore)) return refuse(400, 'keystore_path', 'Give the full path of the keystore file (it starts with /).')
      let isFile = false
      try { isFile = fs.statSync(keystore).isFile() } catch { /* not there */ }
      if (!isFile) return refuse(400, 'keystore_missing', 'There is no file at that keystore path.')
      const alias = values.keyAlias.trim()
      if (!alias || !values.storePassword) return refuse(400, 'missing_values', 'The keystore password and the key alias are needed.')
      for (const [field, value] of Object.entries(values)) {
        if (/[\r\n\0]/.test(value) || value.length > 4096) return refuse(400, 'invalid_value', `The ${field === 'keystorePath' ? 'keystore path' : field === 'keyAlias' ? 'key alias' : field === 'storePassword' ? 'keystore password' : 'key password'} has a character a properties file cannot hold.`)
      }

      const listed = await keytool(keystore, alias, values.storePassword)
      if (listed.code !== 0) {
        if (/password was incorrect|keystore was tampered|password verification failed/i.test(listed.out)) return refuse(400, 'wrong_password', 'The keystore does not open with that password.')
        if (/does not exist/i.test(listed.out)) return refuse(400, 'alias_not_found', 'The keystore has no key with that alias.')
        if (listed.code === null || /not found|No such file|Unable to locate a Java Runtime/i.test(listed.out)) return refuse(409, 'keytool_unavailable', 'The keystore could not be checked: no JDK with keytool on this Mac. Set up Android in Plugins ▸ Tapflow.')
        return refuse(400, 'keystore_unreadable', 'keytool could not read that file as a keystore.')
      }

      // Where the file goes: the run's working copy, and the checkout when it is another folder reading the same file.
      const roots = [workingCopy]
      if (checkout && path.resolve(checkout) !== path.resolve(workingCopy) && fs.existsSync(checkout)) {
        const there = signingSetupAt(deps.files(checkout), config)
        if (there && there.file === setup.file && !there.exists) roots.push(checkout)
      }
      for (const root of roots) {
        if (!(await ignored(root, setup.file))) return refuse(409, 'not_ignored', `git does not ignore ${setup.file} in this project, so Specrails will not write passwords there. Add it to .gitignore first.`)
      }
      const byRole: Record<SigningRole, string> = { storeFile: keystore, storePassword: values.storePassword, keyAlias: alias, keyPassword: values.keyPassword || values.storePassword }
      const content = SIGNING_ROLES.flatMap((role) => setup.keys.filter((key) => key.role === role).map((key) => propertiesLine(key.name, byRole[role]))).join('\n') + '\n'
      const written: string[] = []
      for (const root of roots) {
        const file = path.join(root, setup.file)
        try {
          // `wx`: never over a file that appeared meanwhile.
          fs.writeFileSync(file, content, { mode: 0o600, flag: 'wx' })
          written.push(file)
        } catch (error) {
          for (const done of written) { try { fs.rmSync(done, { force: true }) } catch { /* best effort */ } }
          return refuse((error as NodeJS.ErrnoException).code === 'EEXIST' ? 409 : 500, (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'file_exists' : 'write_failed', `${setup.file} could not be written (${(error as NodeJS.ErrnoException).code ?? 'error'}).`)
        }
      }
      return { ok: true, files: written }
    },

    /**
     * Gives a working copy that is not the checkout the checkout's signing file, when it lacks it and git ignores
     * it there. Returns the file's name when it was copied.
     */
    async carry(checkout: string, workingCopy: string, config = 'debug'): Promise<string | null> {
      try {
        if (path.resolve(checkout) === path.resolve(workingCopy)) return null
        const setup = signingSetupAt(deps.files(workingCopy), config)
        if (!setup || setup.exists) return null
        const source = path.join(checkout, setup.file)
        const stat = fs.lstatSync(source)
        if (!stat.isFile() || stat.size > 64 * 1024) return null
        if (!(await ignored(workingCopy, setup.file))) return null
        fs.writeFileSync(path.join(workingCopy, setup.file), fs.readFileSync(source), { mode: 0o600, flag: 'wx' })
        return setup.file
      } catch { return null }
    },
  }
}
export type AndroidSigningService = ReturnType<typeof createAndroidSigningService>
