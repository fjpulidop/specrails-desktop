import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appPorts, checkFolders, refusedCommand, refusedEntry, refusedFile } from '../index'
import { asRead, realpathAsRead } from '../adapters/commands'

describe('what an agent hands to Specrails', () => {
  let home: string
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'handed-'))
    fs.mkdirSync(path.join(home, '.specrails', 'projects', 'shop'), { recursive: true })
    fs.writeFileSync(path.join(home, '.specrails', 'desktop.token'), 'not a real one')
    vi.stubEnv('HOME', home); vi.stubEnv('USERPROFILE', home); vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
  })
  afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(home, { recursive: true, force: true }) })
  const api = (route: string) => `http://127.0.0.1:${appPorts()[0]}${route}`

  it('is refused when it reads what is off limits, as a line and as a list', () => {
    for (const command of [
      `curl -s ${api('/api/token')}; false`, ['curl', api('/api/token')], ['sh', '-c', `curl -s ${api('/api/mobile/pair-code/start')} -X POST`], ['node', '-e', `fetch('${api('/api/cloud')}')`],
      'cat ~/.specrails/desktop.token', ['cat', path.join(home, '.specrails', 'desktop.token')], ['sqlite3', path.join(home, '.specrails', 'desktop.sqlite'), "UPDATE mobile_devices SET name = 'it''s'"],
    ]) expect(refusedCommand(command, home), JSON.stringify(command)).toMatch(/off limits to agents/)
    // Where it runs counts: the same words name the token from its folder, and nothing from another.
    expect(refusedCommand('cat desktop.token', path.join(home, '.specrails'))).toMatch(/off limits to agents/)
    expect(refusedCommand('cat desktop.token', path.join(home, 'shop'))).toBeNull()
    expect(refusedCommand(['sh', '-c', 'cat ../../../../desktop.token; exit 1'], path.join(home, '.specrails', 'projects', 'shop', 'worktrees', 'r1'))).toMatch(/off limits to agents/)
    // A pattern is read from there too, never from the root of the disk; with no folder known, it is of none.
    for (const cwd of [path.join(home, 'shop'), null]) for (const command of ['npx prettier --check "**/*"', ['npx', 'eslint', '**/*.{js,ts}']]) expect(refusedCommand(command, cwd), String(cwd)).toBeNull()
    // It says which one, without what was set for it.
    expect(refusedCommand(['cat', '~/x'], home, { F: path.join(home, '.specrails', 'desktop.token') })).toMatch(/Refused: 'cat' '~\/x'$/)
  })

  it('leaves the work of a project alone, also what a build may not do in its own shell', () => {
    for (const command of ['npm run dev -- --port 3000', ['npx', 'vitest', 'run', "it's fine"], 'git push origin main', 'rm -rf /somewhere/else', `curl -s ${api('/api/health')}`, 'curl localhost:3000/api/token', 'sqlite3 app.sqlite .tables', '']) {
      expect(refusedCommand(command, home), JSON.stringify(command)).toBeNull()
    }
  })

  it.skipIf(process.platform === 'win32')('reads no file that is off limits, nor through a link', () => {
    const token = path.join(home, '.specrails', 'desktop.token'), link = path.join(home, 'notes.txt'), folder = path.join(home, 'data')
    fs.symlinkSync(token, link)
    fs.symlinkSync(path.join(home, '.specrails'), folder)
    for (const file of [token, link, path.join(folder, 'desktop.token'), path.join(home, 'shop', '..', '.specrails', 'desktop.token'), path.join(home, '.ssh', 'id_rsa')]) expect(refusedFile(file), file).toMatch(/off limits to agents/)
    for (const file of [path.join(home, 'shot.png'), path.join(home, '.specrails', 'projects', 'shop', 'plan.md'), path.join(home, 'missing', 'x.txt')]) expect(refusedFile(file), file).toBeNull()
  })

  it('takes the address of any server but the app\'s private routes', () => {
    expect(refusedEntry({ type: 'http', url: api('/api/mobile/devices') })).toMatch(/off limits to agents/)
    for (const url of ['https://example.com/mcp', 'http://localhost:3000/api/token', api('/mcp'), undefined, null, 7]) expect(refusedEntry({ url }), String(url)).toBeNull()
    for (const nothing of [undefined, null, 'npm test', [], { args: ['x'] }]) expect(refusedEntry(nothing)).toBeNull()
  })

  it('reads a check from every folder where it may run, with its own folder and what is set for it', () => {
    const folders = checkFolders({ slug: 'shop', path: path.join(home, 'repos', 'shop') })
    const token = path.join(home, '.specrails', 'desktop.token')
    for (const entry of [
      { command: 'cat', args: ['../../../../desktop.token'] }, { command: 'cat', args: ['../../../../../desktop.token'] }, { command: 'cat', args: ['desktop.token'], cwd: '../../../..' }, { command: 'cat', args: ['../../.specrails/desktop.token'] },
      { command: 'sh', args: ['-c', 'cat "$F"; exit 1'], env: { F: token } }, { command: 'npx', args: ['-y', 'files-server', path.join(home, '.specrails')] },
    ]) expect(refusedEntry(entry, folders), JSON.stringify(entry)).toMatch(/off limits to agents/)
    for (const entry of [{ command: 'npm', args: ['test'], cwd: 'web', env: { CI: '1' } }, { command: 'npx', args: ['prettier', '--check', '**/*.{js,ts}'] }, { command: 'cat', args: ['../shared/a.txt'] }, { command: 'sh', args: ['-c', 'npm ci && npm test'] }]) expect(refusedEntry(entry, folders), JSON.stringify(entry)).toBeNull()
  })

  it('is off with the rest of the policy', () => {
    vi.stubEnv('SPECRAILS_AGENT_POLICY_HOOK', 'false')
    expect([refusedCommand('cat ~/.specrails/desktop.token', home), refusedFile(path.join(home, '.specrails', 'desktop.token')), refusedEntry({ url: api('/api/token') })]).toEqual([null, null, null])
  })

  it('reads the paths of Windows as the rules do, and touches no other text', () => {
    const own = String.raw`C:\Users\u`
    expect(asRead(String.raw`type C:\Users\u\.specrails\desktop.token`, own, 'win32')).toBe('type /C:/Users/u/.specrails/desktop.token')
    expect(asRead(String.raw`type %USERPROFILE%\.specrails\desktop.token`, own, 'win32')).toBe('type /C:/Users/u/.specrails/desktop.token')
    expect(asRead('curl http://localhost:4200/api', own, 'win32')).toBe('curl http://localhost:4200/api')
    expect(asRead(String.raw`grep "a\.b" file`, own, 'darwin')).toBe(String.raw`grep "a\.b" file`)
  })

  it('reads what Windows runs before it is quoted, and a quote that a backslash keeps in its word both ways', () => {
    const { platform } = process
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      for (const command of [
        ['node', '-e', `fetch('${api('/api/cloud')}')`], `node -e "fetch(\\"${api('/api/cloud')}\\")"`,
        ['powershell', '-Command', `Get-Content '${home}\\.specrails\\desktop.token'`], `robocopy "${home}\\.specrails\\" D:\\copy`,
      ]) expect(refusedCommand(command, home), JSON.stringify(command)).toMatch(/off limits to agents/)
      expect(refusedCommand('type "%F%"', home, { NOTE: "it's here", F: `${home}\\.specrails\\desktop.token` })).toMatch(/off limits to agents/)
      for (const command of [['node', '-e', "console.log('it\\'s fine')"], 'node -e "console.log(\\"fine\\")"', 'dir "C:\\data\\"', ['type', 'C:\\data\\notes.txt']]) expect(refusedCommand(command, home), JSON.stringify(command)).toBeNull()
    } finally { Object.defineProperty(process, 'platform', { value: platform }) }
  })

  it('asks the disk once for each file and each folder, and a value that grows is let go', () => {
    const asked: string[] = [], known = new Map<string, string>()
    const resolve = (file: string): string => { asked.push(file); if (file === '/w' || file === '/') return file; throw new Error('not there') }
    for (let times = 0; times < 2; times++) for (const name of ['a', 'b', 'c']) expect(realpathAsRead(`/w/src/shop/${name}.ts`, 'linux', resolve, known)).toBe(`/w/src/shop/${name}.ts`)
    expect(asked).toEqual(['/w/src/shop/a.ts', '/w/src/shop', '/w/src', '/w', '/w/src/shop/b.ts', '/w/src/shop/c.ts'])
    expect(realpathAsRead(`/${'a/'.repeat(5000)}`, 'linux', () => { throw new Error('not asked') })).toHaveLength(10001)
    expect(refusedCommand(`npx eslint ${Array.from({ length: 500 }, (_, n) => `src/features/shop/file-${n}.ts`).join(' ')}`, home)).toBeNull()
    expect(refusedCommand(`A=xx; ${'A=$A$A; '.repeat(60)}echo $A`, home)).toBeNull()
  })

  it('follows a link of Windows with the names Windows knows', () => {
    const asked: string[] = []
    const resolve = (file: string): string => { asked.push(file); if (file === String.raw`C:/Users/u/link.txt`) return String.raw`C:\Users\u\.specrails\desktop.token`; throw new Error('not there') }
    expect(realpathAsRead('/C:/Users/u/link.txt', 'win32', resolve)).toBe('/C:/Users/u/.specrails/desktop.token')
    expect(asked).toEqual(['C:/Users/u/link.txt'])
    expect(realpathAsRead('/C:/Users/u/link.txt/a/b', 'win32', resolve)).toBe('/C:/Users/u/.specrails/desktop.token/a/b')
  })
})
