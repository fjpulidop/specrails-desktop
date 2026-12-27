import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { redact } from '../../../mobile/mobile-redact'
import { writtenPath } from './written-path'
import { givenFiles, pictureFile, writtenPictures } from './written-pictures'
import { pathForPhone, picturesForPhone } from './written-pictures-text'

/** The same ones that the window follows, so that both find the same pictures in the same text. */
const cases = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../client/src/features/missions/lib/__tests__/written-picture-cases.json'), 'utf8')) as {
  paths: Array<{ of: string; address: string; path: string | null }>
  texts: Array<{ of: string; text: string; shows: string[] }>
}

describe('the pictures that a text shows', () => {
  it.each(cases.paths)('$of', ({ address, path: said }) => { expect(writtenPath(address)).toBe(said) })
  it.each(cases.texts)('$of', ({ text, shows }) => { expect(writtenPictures(text)).toEqual(shows) })

  it('are 20 at most', () => {
    expect(writtenPictures(Array.from({ length: 30 }, (_, i) => `![${i}](${i}.png)`).join('\n'))).toHaveLength(20)
  })

  it('are looked for in a moment, whatever the text is', () => {
    const long = ['![a', '![', '![](', '![](a(b)', '![a [b] ', '`', '``` ', '![a](<b ', '![a](b "c ', '![]( \t'].map((piece) => piece.repeat(20_000))
    const from = performance.now()
    for (const text of long) writtenPictures(text)
    expect(performance.now() - from).toBeLessThan(5_000)
  })
})

describe('the attached files that a text gives', () => {
  it('are the ones of its links and its pictures, each once, and none that is written as code', () => {
    expect(givenFiles('[The report](attachment:a-1), ![The car](<attachment:b-2>) and [again](attachment:a-1), not `[x](attachment:c-3)` nor [y](docs/a.png)')).toEqual(['a-1', 'b-2'])
  })
})

describe('the file that a path says', () => {
  let home: string, shop: string, web: string
  const write = (file: string): string => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x'); return file }
  beforeEach(() => {
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'written-pictures-')))
    shop = path.join(home, 'shop'); web = path.join(home, 'web')
    write(path.join(shop, 'docs', 'a.png')); write(path.join(web, 'docs', 'b.png')); write(path.join(home, 'outside.png'))
  })
  afterEach(() => { fs.rmSync(home, { recursive: true, force: true }) })

  it('is found in the folders of the mission, by its whole path or from any of them', () => {
    expect(pictureFile('docs/a.png', [shop, web])).toBe(path.join(shop, 'docs', 'a.png'))
    expect(pictureFile('./docs/b.png', [shop, web])).toBe(path.join(web, 'docs', 'b.png'))
    expect(pictureFile(path.join(web, 'docs', 'b.png'), [shop, web])).toBe(path.join(web, 'docs', 'b.png'))
    // From the folder that holds the repositories.
    expect(pictureFile('web/docs/b.png', [shop, web])).toBe(path.join(web, 'docs', 'b.png'))
  })

  it('is anywhere in this computer when the path is whole, and never in another one', () => {
    expect(pictureFile(path.join(home, 'outside.png'), [shop])).toBe(path.join(home, 'outside.png'))
    expect(pictureFile(path.join(home, 'gone.png'), [shop])).toBeNull()
    for (const written of ['//computer/folder/a.png', '\\\\computer\\folder\\a.png']) expect(pictureFile(written, [shop])).toBeNull()
  })

  it('is not one of somewhere else when the path is not whole', () => {
    const outside = path.join(home, 'outside.png')
    fs.symlinkSync(outside, path.join(shop, 'link.png'))
    fs.symlinkSync(home, path.join(shop, 'up'))
    for (const written of ['../outside.png', 'docs/../../outside.png', 'outside.png', 'link.png', 'up/outside.png', 'docs/gone.png', path.join(home, 'shop-2', 'a.png')]) expect(pictureFile(written, [shop, web])).toBeNull()
    expect(pictureFile('docs/a.png', [])).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('is found when the folder is reached by a link', () => {
    const link = path.join(home, 'work')
    fs.symlinkSync(shop, link)
    // The agent says where it is by either of the two.
    expect(pictureFile(path.join(link, 'docs', 'a.png'), [link])).toBe(path.join(link, 'docs', 'a.png'))
    expect(pictureFile(path.join(shop, 'docs', 'a.png'), [link])).toBe(path.join(shop, 'docs', 'a.png'))
  })
})

describe('the pictures of a text, for a phone', () => {
  it.each(['/Users/ana/shop/a.png', 'C:\\\\Users\\\\ana\\\\a.png', 'D:/games/a.png', '~/a.png', 'file:///home/ana/a%20b.png', '/tmp/100%25 (1).png'])('%s: only its name goes, and the phone finds it by that', (address) => {
    const [path] = writtenPictures(`![car](<${address}>)`), told = picturesForPhone(`See ![car](<${address}> "Now") here`)
    expect(told).toMatch(/^See !\[car\]\(<pictures\/[0-9a-f]{8}\/[^/]+\.png> "Now"\) here$/)
    expect(writtenPictures(told)).toEqual([pathForPhone(path!)])
    // It is the same when it is prepared twice.
    expect(picturesForPhone(told)).toBe(told)
    expect(redact(told)).toBe(told)
  })

  it('stay as they are when they say no folder of the computer', () => {
    for (const text of ['![a](docs/a.png)', '![a](https://example.com/a.png)', '![a](attachment:a-1)', '[a](/Users/ana/a.png)']) expect(picturesForPhone(text)).toBe(text)
  })

  it('are told apart when they have the same name', () => {
    expect(pathForPhone('/one/a.png')).not.toBe(pathForPhone('/two/a.png'))
  })
})
