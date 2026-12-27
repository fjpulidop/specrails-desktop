import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import { forPhone, redact, stripHome, scrubAbsolutePaths } from './mobile-redact'

afterEach(() => { vi.restoreAllMocks() })

describe('mobile-redact', () => {
  it('recognizes Windows HOME case and separator variants, including spaced profile names', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('C:\\Users\\José Smith')
    expect(stripHome('at c:/users/JOSÉ smith/projects/app')).toBe('at ~/projects/app')
    expect(stripHome('"C:\\USERS\\José Smith\\My Project"')).toBe('"~\\My Project"')
    expect(stripHome('C:\\Users\\José Smithson\\secret')).toBe('C:\\Users\\José Smithson\\secret')
    expect(redact({ detail: 'C:\\Users\\José Smithson\\secret' })).toEqual({ detail: '[path]' })
  })

  it('recognizes UNC HOME without changing ordinary prose or URL paths', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('\\\\server\\Profiles\\Jane Doe')
    expect(stripHome('\\\\SERVER\\profiles\\JANE DOE\\project')).toBe('~\\project')
    expect(scrubAbsolutePaths('see https://example.com/a/b and /specrails:implement #2')).toBe('see https://example.com/a/b and /specrails:implement #2')
  })

  it('strips the home dir from strings', () => {
    const home = os.homedir()
    expect(stripHome(`${home}/repos/x`)).toBe('~/repos/x')
    expect(stripHome('no home here')).toBe('no home here')
  })

  it('leaves the pointers of an answer as they are, and nothing that only looks like one', () => {
    expect(forPhone({ data: { title: 'in /Users/ana/app', token: 'x' }, untrusted: ['/data/title', '/data/items/0', 'C:\\x', 7, '/a b'] })).toEqual({ data: { title: 'in [path]' }, untrusted: ['/data/title', '/data/items/0'] })
    expect(forPhone({ data: null })).toEqual({ data: null })
  })

  it('drops sensitive keys at any depth', () => {
    const input = {
      id: 'p1',
      path: '/Users/x/secret',
      db_path: '/Users/x/db.sqlite',
      nested: { absolutePath: '/a/b', keep: 'yes', cwd: '/c' },
      list: [{ projectPath: '/p', name: 'ok' }],
    }
    const out = redact(input) as Record<string, unknown>
    expect(out.path).toBeUndefined()
    expect(out.db_path).toBeUndefined()
    expect((out.nested as Record<string, unknown>).absolutePath).toBeUndefined()
    expect((out.nested as Record<string, unknown>).cwd).toBeUndefined()
    expect((out.nested as Record<string, unknown>).keep).toBe('yes')
    expect((out.list as Array<Record<string, unknown>>)[0].projectPath).toBeUndefined()
    expect((out.list as Array<Record<string, unknown>>)[0].name).toBe('ok')
  })

  it('scrubs the home dir inside surviving strings (e.g. job command)', () => {
    const home = os.homedir()
    const out = redact({ command: `cd ${home}/p && run` }) as { command: string }
    expect(out.command).toBe('cd ~/p && run')
  })

  it('passes primitives through unchanged and never mutates input', () => {
    expect(redact(42)).toBe(42)
    expect(redact(true)).toBe(true)
    expect(redact(null)).toBe(null)
    const input = { a: 1 }
    redact(input)
    expect(input).toEqual({ a: 1 })
  })

  // ── BUG-MOBILE-06: scrub absolute paths outside $HOME and under un-keyed fields ──
  describe('absolute-path scrubbing (BUG-MOBILE-06)', () => {
    it('scrubs POSIX absolute paths NOT under $HOME', () => {
      expect(scrubAbsolutePaths('/Volumes/Work/repo')).toBe('[path]')
      expect(scrubAbsolutePaths('error at /tmp/x/file.ts:10')).toBe('error at [path]')
      expect(scrubAbsolutePaths('/srv/app/main and /opt/lib/x')).toBe('[path] and [path]')
    })

    it('leaves whole an address of the project, which is no folder of the computer', () => {
      const told = 'Add "photo": "/photos/pan-24.jpg" to it, and GET /api/orders/42 answers it (/users/7/orders too).'
      expect(redact({ content: told })).toEqual({ content: told })
      expect(scrubAbsolutePaths('see /photos/pan-24.jpg in /Users/ana/shop/public/photos/pan-24.jpg')).toBe('see /photos/pan-24.jpg in [path]')
    })

    it('scrubs a folder that only this computer has at its top, and the ones of other systems', () => {
      const [ofThisOne] = fs.readdirSync('/').filter((name) => /^[a-z]+$/i.test(name))
      expect(scrubAbsolutePaths(`in /${ofThisOne}/secret/x`)).toBe('in [path]')
      expect(scrubAbsolutePaths('/home/ana/app, /c/Users/ana/app and file:///Volumes/Work/app/index.html')).toBe('[path] [path] and file://[path]')
    })

    it('scrubs Windows drive and UNC paths', () => {
      expect(scrubAbsolutePaths('C:\\Users\\bob\\repo')).toBe('[path]')
      expect(scrubAbsolutePaths('D:/code/project')).toBe('[path]')
      expect(scrubAbsolutePaths('[a](<C:\\Users\\bob\\a.md>)')).toBe('[a](<[path]>)')
      expect(scrubAbsolutePaths('\\\\server\\share\\x')).toBe('[path]')
    })

    it.each(['"', "'", '`'])('scrubs a whole quoted Windows path, including spaced filenames, with %s delimiters', (quote) => {
      const input = `failed opening ${quote}D:\\Work Projects\\Private Client\\invoice draft.txt${quote}: access denied`
      expect(scrubAbsolutePaths(input)).toBe(`failed opening ${quote}[path]${quote}: access denied`)
      expect(scrubAbsolutePaths(`${quote}\\\\fileserver\\Team Share\\Private Folder\\file name.txt${quote}`)).toBe(`${quote}[path]${quote}`)
    })

    it('scrubs unquoted spaced intermediate components while retaining following error text', () => {
      expect(scrubAbsolutePaths('cannot open C:\\Work Projects\\secret\\file.ts (missing)')).toBe('cannot open [path] (missing)')
      expect(scrubAbsolutePaths('D:/Work Projects/secret/file.ts and ordinary prose')).toBe('[path] and ordinary prose')
      expect(scrubAbsolutePaths('\\\\fileserver\\Team Share\\file.txt is missing')).toBe('[path] is missing')
    })

    it('preserves URLs, slash-commands, and bare slashes', () => {
      expect(scrubAbsolutePaths('see https://specrails.dev/companion-signal.php')).toBe(
        'see https://specrails.dev/companion-signal.php',
      )
      // The gateway forwards `/specrails:implement #34` verbatim — single segment.
      expect(scrubAbsolutePaths('/specrails:implement #34')).toBe('/specrails:implement #34')
      expect(scrubAbsolutePaths('a / b')).toBe('a / b')
      expect(scrubAbsolutePaths('plain text')).toBe('plain text')
    })

    it('redact() scrubs an absolute path outside $HOME carried by an un-keyed field', () => {
      // Job command / error message fields are NOT in SENSITIVE_KEYS, so before
      // this fix a non-$HOME path leaked verbatim to the phone.
      const out = redact({
        command: 'run /Volumes/Work/secret/repo',
        error: { message: 'ENOENT: /etc/passwd/shadow not found' },
        list: ['/mnt/data/db.sqlite'],
      }) as { command: string; error: { message: string }; list: string[] }
      expect(out.command).toBe('run [path]')
      expect(out.error.message).toBe('ENOENT: [path] not found')
      expect(out.list[0]).toBe('[path]')
    })

    it('still collapses $HOME to ~ before scrubbing (no double-redaction of home paths)', () => {
      const home = os.homedir()
      const out = redact({ command: `cd ${home}/repos/x && run` }) as { command: string }
      expect(out.command).toBe('cd ~/repos/x && run')
    })
  })

  describe('project-tree paths', () => {
    const worktree = '/private/tmp/x/srhome/.specrails/projects/demo-parity/worktrees/12a27fc6/ticket-3'
    it('reads a ticket worktree path from its root', () => {
      expect(redact(`open "${worktree}/index.html" "${worktree}/propuestas/calido.html"`))
        .toBe('open "index.html" "propuestas/calido.html"')
    })
    it('reads a workspace path from its root, and the root itself as .', () => {
      expect(redact('see /Volumes/W/.specrails/projects/p/workspace/src/a.ts and cd /Volumes/W/.specrails/projects/p/workspace'))
        .toBe('see src/a.ts and cd .')
    })
    it('collapses a home-rooted project tree too', () => {
      const home = os.homedir()
      expect(redact(`${home}/.specrails/projects/p/worktrees/id/t/README.md`)).toBe('README.md')
    })
    it('leaves other absolute paths scrubbed', () => {
      expect(redact('cat /Volumes/Work/notes.txt')).toBe('cat [path]')
    })
  })
})
