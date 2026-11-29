import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { simulatorAppZipArgs } from '../mobile-project'
import { zipWithDitto } from '../adapters/delivery'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

describe('zipping a simulator app for Tapflow', () => {
  it('keeps the parent folder and drops macOS metadata', () => {
    expect(simulatorAppZipArgs('/b/Shop.app', '/t/Shop.app.zip')).toEqual(['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', '--zlibCompressionLevel', '0', '--keepParent', '/b/Shop.app', '/t/Shop.app.zip'])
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
