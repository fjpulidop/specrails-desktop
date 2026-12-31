import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPictureCache } from './picture-cache'

let folder: string
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pictures-')) })
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }) })
const picture = (bytes: number, fill = 1) => ({ type: 'image/png' as const, content: new Uint8Array(bytes).fill(fill) })

describe('the pictures of other computers that were seen here', () => {
  it('are kept as they came, for this person alone, until their mission goes or all of them', async () => {
    const cache = createPictureCache(path.join(folder, 'seen'))
    await cache.write('m1', 'a', picture(10, 5)); await cache.write('m2', 'a', picture(3))
    expect(await cache.read('m1', 'a')).toEqual(picture(10, 5))
    if (process.platform !== 'win32') expect(fs.statSync(path.join(folder, 'seen', 'm1', 'a')).mode & 0o777).toBe(0o600)
    cache.clear('m1')
    expect([await cache.read('m1', 'a'), await cache.read('m2', 'a')]).toEqual([null, picture(3)])
    cache.clear()
    expect(await cache.read('m2', 'a')).toBeNull()
  })
  it('leave when they take too much, those that nobody has looked at for longest first', async () => {
    const cache = createPictureCache(folder, 450), old = (key: string, at: number) => fs.utimesSync(path.join(folder, 'm', key), at, at)
    await cache.write('m', 'a', picture(100)); old('a', 1000)
    await cache.write('m', 'b', picture(100)); old('b', 2000)
    await cache.read('m', 'a')
    await cache.write('m', 'c', picture(100))
    expect((await Promise.all(['a', 'b', 'c'].map(key => cache.read('m', key)))).map(Boolean)).toEqual([true, false, true])
  })
  it('are never out of their folder, and what is not one is none', async () => {
    const cache = createPictureCache(path.join(folder, 'seen'))
    await cache.write('..', 'x', picture(1)); await cache.write('m', '../x', picture(1)); cache.clear('..')
    expect(fs.readdirSync(folder)).toEqual([])
    await cache.write('m', 'x', picture(1)); fs.writeFileSync(path.join(folder, 'seen', 'm', 'x'), 'what')
    expect(await cache.read('m', 'x')).toBeNull()
  })
})
