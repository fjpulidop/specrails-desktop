import { describe, expect, it } from 'vitest'
import { createPortablePaths, eachText, keepingLocal, portableText } from './portable'

describe('paths on their way out', () => {
  const portable = createPortablePaths(['/Users/ana/code/shop', '/Users/ana/code/shop-api', 'C:\\Users\\Ana\\shop'], '/Users/ana')
  it('are told from the root of what they are in, and the person is not named', () => {
    const cases: Array<[string, string]> = [
      ['/Users/ana/code/shop/src/a.ts', 'src/a.ts'], ['/Users/ana/code/shop', '.'], ['/Users/ana/code/shop/', './'], ['cd /Users/ana/code/shop && ls', 'cd . && ls'],
      ['/Users/ana/code/shop-api/x and (/Users/ana/code/shop/y)', 'x and (y)'], ['/Users/ana/code/shop-two/x', '~/code/shop-two/x'], ['/Users/ana', '~'], ['/Users/ana/.zshrc', '~/.zshrc'], ['/Users/anabel/x', '/Users/anabel/x'],
      ['file:///Users/ana/code/shop/a.ts', 'file:a.ts'], ['C:\\Users\\Ana\\shop\\src\\a.ts', 'src/a.ts'], ['https://example.com/Users/ana/x', 'https://example.com/Users/ana/x'], ['and/or', 'and/or'], ['nothing', 'nothing'],
    ]
    for (const [text, said] of cases) expect(portable(text), text).toBe(said)
  })

  it('of Windows are told with the slash that every computer reads, and nothing else changes', () => {
    const windows = createPortablePaths(['C:\\Users\\Ana\\shop', '\\\\nas\\code\\api'], 'C:\\Users\\Ana')
    const cases: Array<[string, string]> = [
      ['Read C:\\Users\\Ana\\notes\\style.md first.', 'Read ~/notes/style.md first.'], ['C:/Users/Ana/shop\\web\\a.ts', 'web/a.ts'], ['"C:\\\\Users\\\\Ana\\\\shop\\\\src\\\\a.ts"', '"src/a.ts"'],
      ['C:\\Users\\Ana\\shop\\a\\b;C:\\Users\\Ana\\c\\d', 'a/b;~/c/d'], ['--in=C:\\Users\\Ana\\shop\\web\\*.ts matches \\d+', '--in=web/*.ts matches \\d+'], ['\\\\nas\\code\\api\\src\\b.ts', 'src/b.ts'],
      ['D:\\other\\x', 'D:\\other\\x'], ['C:\\Users\\Ana\\shop-two\\x', '~/shop-two/x'], ['C:\\Users\\Anabel\\x', 'C:\\Users\\Anabel\\x'],
    ]
    for (const [text, said] of cases) expect(windows(text), text).toBe(said)
    // On a Mac it is part of a name.
    expect(portable('cat /Users/ana/code/shop/My\\ file.ts')).toBe('cat My\\ file.ts')
  })

  it('of a command are told from the folder it runs in', () => {
    const leave = (command: { command: string; args: string[]; cwd?: string }) => eachText(command, (text, key, from) => portableText(portable, text, key, from)), shop = '/Users/ana/code/shop'
    expect(leave({ command: `${shop}/run`, args: [`${shop}/a.json`, shop, `--in=${shop}/x`, 'b'] })).toEqual({ command: './run', args: ['a.json', '.', '--in=x', 'b'] })
    expect(leave({ command: `${shop}/bin/run`, args: [`${shop}/web/a.json`, shop], cwd: `${shop}/web/` })).toEqual({ command: '../bin/run', args: ['../web/a.json', '..'], cwd: 'web/' })
    expect(leave({ command: 'npm', args: [`${shop}/a.json`], cwd: './web/app' })).toEqual({ command: 'npm', args: ['../../a.json'], cwd: './web/app' })
    for (const cwd of [shop, '.', '../beside', '/opt/x', `/Users/ana/other`]) expect((leave({ command: 'npm', args: [`${shop}/a.json`], cwd }) as { args: string[] }).args, cwd).toEqual(['a.json'])
  })
})

describe('what arrives over what is here', () => {
  it('changes what changed, and leaves the rest in the words of this computer', () => {
    const local = { cwd: '/here/web', conversation: 'm', list: [{ id: 'a', path: '/here/a', mine: 1 }, { id: 'b', path: '/here/b' }] }
    const travelled = { cwd: 'web', list: [{ id: 'a', path: 'a' }, { id: 'b', path: 'b' }] }
    expect(keepingLocal(local, travelled, travelled)).toBe(local)
    expect(keepingLocal(local, travelled, { cwd: 'web', list: [{ id: 'b', path: 'b' }, { id: 'c', path: 'c' }, { id: 'a', path: 'a2' }] })).toEqual({ cwd: '/here/web', conversation: 'm', list: [{ id: 'b', path: '/here/b' }, { id: 'c', path: 'c' }, { id: 'a', path: 'a2', mine: 1 }] })
    expect(keepingLocal(local, travelled, { list: [] })).toEqual({ conversation: 'm', list: [] })
    expect(keepingLocal(undefined, undefined, travelled)).toBe(travelled)
  })
})
