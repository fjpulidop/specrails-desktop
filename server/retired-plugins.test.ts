import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initDesktopDb } from './desktop-db'
import type { DbInstance } from './db'
import { clearRetiredPlugins, removeSerenaServer } from './retired-plugins'

let home: string, workspace: string, db: DbInstance
const OURS = { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena', 'serena', 'start-mcp-server'] }
const write = (file: string, text: string): string => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file }
const inHome = (...parts: string[]): string => path.join(home, '.specrails', ...parts)
const setting = (key: string): unknown => db.prepare('SELECT value FROM desktop_settings WHERE key = ?').pluck().get(key)
const set = (key: string, value: string): void => { db.prepare('INSERT OR REPLACE INTO desktop_settings (key, value) VALUES (?, ?)').run(key, value) }
const clear = (projects = [{ slug: 'shop' }]) => clearRetiredPlugins({ db, home, projects })

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'retired-plugins-')))
  workspace = inHome('projects', 'shop', 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  db = initDesktopDb(':memory:')
})
afterEach(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }) })

describe('what the plugins left on this computer', () => {
  it('is taken away once: their tools, their key, their settings and what they wrote for the agents', async () => {
    for (const file of ['tools/uv/cache/a', 'tools/tapflow/service.log', 'tools/bin/headroom', 'mobile-build/x/a', 'mobile-logs/b', 'jira-secret.key']) write(inHome(file), 'x')
    set('plugins.headroom.state', '{}'); set('plugins.tapflow.state', '{}'); set('tapflow.platforms.p1', '[]'); set('theme', 'dark')
    write(path.join(workspace, '.mcp.json'), JSON.stringify({ mcpServers: { serena: OURS, mine: { command: 'mine' } }, other: 1 }))
    write(path.join(workspace, 'CLAUDE.md'), 'Before\n\n<!-- specrails-desktop-managed:serena:start -->\nUse Serena\n<!-- specrails-desktop-managed:serena:end -->\n\nAfter\n')
    write(path.join(workspace, 'AGENTS.md'), '<!-- specrails-hub-managed:serena:start -->\nUse Serena\n<!-- specrails-hub-managed:serena:end -->\n')
    write(path.join(workspace, '.claude/agents/custom-serena.md'), 'hints (auto-installed by Specrails)')
    write(path.join(workspace, '.specrails/plugins/state.json'), '{}')

    expect(await clear()).toEqual({ done: true, failed: [] })
    expect(fs.readdirSync(inHome())).toEqual(['projects'])
    expect(JSON.parse(fs.readFileSync(path.join(workspace, '.mcp.json'), 'utf8'))).toEqual({ mcpServers: { mine: { command: 'mine' } }, other: 1 })
    expect(fs.readFileSync(path.join(workspace, 'CLAUDE.md'), 'utf8')).toBe('Before\n\nAfter\n')
    expect(fs.existsSync(path.join(workspace, 'AGENTS.md'))).toBe(false)
    expect(fs.existsSync(path.join(workspace, '.claude/agents/custom-serena.md'))).toBe(false)
    expect(fs.existsSync(path.join(workspace, '.specrails/plugins'))).toBe(false)
    expect([setting('plugins.headroom.state'), setting('plugins.tapflow.state'), setting('tapflow.platforms.p1'), setting('theme')]).toEqual([undefined, undefined, undefined, 'dark'])

    // The next start looks at nothing: what is there now is somebody else's.
    write(inHome('tools/uv/new'), 'x')
    expect(await clear()).toEqual({ done: true, failed: [] })
    expect(fs.existsSync(inHome('tools/uv/new'))).toBe(true)
  })

  it('leaves what the person put there: a server of their own, a file that is a link, other tools', async () => {
    const own = write(path.join(workspace, '.mcp.json'), JSON.stringify({ mcpServers: { serena: { command: 'serena', args: ['start'] } } })), before = fs.readFileSync(own, 'utf8')
    const repository = write(path.join(home, 'repo', 'CLAUDE.md'), '<!-- specrails-desktop-managed:serena:start -->\nx\n<!-- specrails-desktop-managed:serena:end -->\n')
    fs.symlinkSync(repository, path.join(workspace, 'CLAUDE.md'))
    write(path.join(workspace, '.claude/agents/custom-serena.md'), 'My own agent')
    write(inHome('tools/other/a'), 'x')
    expect((await clear()).done).toBe(true)
    expect(fs.readFileSync(own, 'utf8')).toBe(before)
    expect(fs.readFileSync(repository, 'utf8')).toContain('serena:start')
    expect(fs.existsSync(path.join(workspace, '.claude/agents/custom-serena.md'))).toBe(true)
    expect(fs.existsSync(inHome('tools/other/a'))).toBe(true)
  })

  it('is tried again at the next start when something could not be taken away', async () => {
    fs.mkdirSync(path.join(workspace, '.claude/agents'), { recursive: true })
    write(path.join(workspace, '.mcp.json'), JSON.stringify({ mcpServers: { serena: OURS } }))
    fs.chmodSync(workspace, 0o500)
    const first = process.getuid?.() === 0 || process.platform === 'win32' ? null : await clear()
    fs.chmodSync(workspace, 0o700)
    if (first) { expect(first).toEqual({ done: false, failed: ['the workspace of shop'] }); expect(setting('retired_plugins.cleared')).toBeUndefined() }
    expect((await clear()).done).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(workspace, '.mcp.json'), 'utf8'))).toEqual({ mcpServers: {} })
  })

  it('touches no file of servers it cannot read', () => {
    expect(removeSerenaServer(path.join(workspace, 'none.json'))).toBe(false)
    expect(removeSerenaServer(write(path.join(workspace, 'broken.json'), '{ serena'))).toBe(false)
    expect(removeSerenaServer(write(path.join(workspace, 'list.json'), '[]'))).toBe(false)
  })
})
