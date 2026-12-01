import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildRefusalMessage, formatBytes, simulatorAppZipArgs, zipLevelFor } from '../mobile-project'
import { zipWithDitto } from '../adapters/delivery'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

describe('zipping a simulator app for Tapflow', () => {
  it('keeps the parent folder and drops macOS metadata', () => {
    expect(simulatorAppZipArgs('/b/Shop.app', '/t/Shop.app.zip')).toEqual(['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', '--zlibCompressionLevel', '0', '--keepParent', '/b/Shop.app', '/t/Shop.app.zip'])
  })

  it('[spec:tapflow-large-builds/large-app-delivery] stores a small app and compresses one of 400 MiB or more', () => {
    expect(zipLevelFor(0)).toBe(0)
    expect(zipLevelFor(400 * 1024 * 1024 - 1)).toBe(0)
    expect(zipLevelFor(400 * 1024 * 1024)).toBe(1)
    expect(simulatorAppZipArgs('/b/Shop.app', '/t/Shop.app.zip', 1)).toEqual(['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', '--zlibCompressionLevel', '1', '--keepParent', '/b/Shop.app', '/t/Shop.app.zip'])
  })

  it('[spec:tapflow-large-builds/build-too-large] says the size of a build Tapflow refuses for its size, and what to do', () => {
    expect(buildRefusalMessage('Shop.app.zip', 526_128_964, 400, 'File exceeds the upload size limit'))
      .toBe("Tapflow refused the build: Shop.app.zip is 502 MB, over Tapflow's upload limit. Turn Tapflow off and on in Plugins ▸ Tapflow (Specrails starts it with a 2 GB limit), or set TAPFLOW_MAX_BUILD_BYTES for a larger one.")
    expect(buildRefusalMessage('Big.app.zip', null, 400, 'file exceeds the upload SIZE LIMIT')).toMatch(/Big\.app\.zip is too large, over/)
    expect(buildRefusalMessage('Shop.apk', 10, 400, 'Not a valid build')).toBe('Tapflow refused the build (HTTP 400: Not a valid build).')
    expect(buildRefusalMessage('Shop.apk', 10, 500, null)).toBe('Tapflow refused the build (HTTP 500).')
    expect([formatBytes(1), formatBytes(259_074_686), formatBytes(3 * 1024 ** 3)]).toEqual(['1 MB', '247 MB', '3.0 GB'])
  })

  it.runIf(process.platform === 'darwin')('[spec:tapflow-large-builds/large-app-delivery] a compressed zip is smaller and unpacks to the same app', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-zip-')); dirs.push(root)
    const app = path.join(root, 'Big.app')
    fs.mkdirSync(path.join(app, 'Frameworks'), { recursive: true })
    fs.writeFileSync(path.join(app, 'Big.debug.dylib'), 'symbol table '.repeat(40_000))
    fs.writeFileSync(path.join(app, 'Frameworks', 'Kit'), 'kit')
    await zipWithDitto(app, path.join(root, 'stored.zip'))
    await zipWithDitto(app, path.join(root, 'packed.zip'), 1)
    expect(fs.statSync(path.join(root, 'packed.zip')).size).toBeLessThan(fs.statSync(path.join(root, 'stored.zip')).size / 10)
    execFileSync('ditto', ['-x', '-k', path.join(root, 'packed.zip'), path.join(root, 'out')])
    expect(fs.readFileSync(path.join(root, 'out', 'Big.app', 'Big.debug.dylib'), 'utf8')).toBe('symbol table '.repeat(40_000))
    expect(fs.readFileSync(path.join(root, 'out', 'Big.app', 'Frameworks', 'Kit'), 'utf8')).toBe('kit')
  })

  it.runIf(process.platform === 'darwin')('[spec:mobile-device-testing/run-on-device] never puts ._ entries in the zip (an app whose files carry extended attributes)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-zip-')); dirs.push(root)
    const ext = path.join(root, 'Blear.app', 'PlugIns', 'Action Extension.appex')
    fs.mkdirSync(ext, { recursive: true })
    fs.writeFileSync(path.join(root, 'Blear.app', 'Info.plist'), '<plist/>')
    fs.writeFileSync(path.join(ext, 'Info.plist'), '<plist/>')
    for (const file of [path.join(root, 'Blear.app', 'Info.plist'), ext]) execFileSync('xattr', ['-w', 'com.apple.provenance', 'x', file])
    const zip = path.join(root, 'Blear.app.zip')
    await zipWithDitto(path.join(root, 'Blear.app'), zip)
    const listing = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean)
    expect(listing).toEqual(expect.arrayContaining(['Blear.app/Info.plist', 'Blear.app/PlugIns/Action Extension.appex/Info.plist']))
    expect(listing.filter((entry) => /(^|\/)\._/.test(entry) || entry.startsWith('__MACOSX'))).toEqual([])
  })
})
