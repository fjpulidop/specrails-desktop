import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeAdapter } from '../../../providers/claude-adapter'
import { codexAdapter } from '../../../providers/codex-adapter'
import { mergePolicyHook, updateClaudeLocalSettings } from '../../agent-policy'
import { MANAGED_LOCAL_SETTINGS, OVERLAY_MANIFEST, USER_INSTRUCTIONS_RULE_PATH, applyWorktreeOverlay, readOverlayManifest } from '../../../worktree-overlay'
import {
  APP_OWNED_SIDECAR,
  UserEnvironmentCarrier,
  carryIntoAppOwnedDir,
  carryIntoWorktree,
  overlayUserScope,
  readCarriedScope,
  renderMemoryFile,
} from '../adapters/carry'

const POLICY = "'/usr/bin/node' '/home/x/.specrails/agent-policy/specrails-policy-hook-7.cjs' --specrails-home '/home/x'"
const USER_HOOK = { matcher: 'Bash', hooks: [{ type: 'command', command: '~/.claude/hooks/rewrite.sh' }] }
const USER_STOP = { hooks: [{ type: 'command', command: 'say done' }] }

let home: string
let claude: string
let work: string

function write(file: string, body: string | object): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body, null, 2))
}
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
const linkTarget = (file: string) => path.resolve(path.dirname(file), fs.readlinkSync(file))
const location = () => ({ env: {}, home: () => home })

/** Windows for somebody who is not its administrator: a folder can be linked, a single file cannot. */
function withoutRights<T>(run: () => T): T {
  const { platform } = process, link = fs.symlinkSync
  Object.defineProperty(process, 'platform', { value: 'win32' })
  const links = vi.spyOn(fs, 'symlinkSync').mockImplementation((target, at, type) => {
    if (type !== 'junction') throw Object.assign(new Error(`EPERM: operation not permitted, symlink '${String(target)}' -> '${String(at)}'`), { code: 'EPERM' })
    link(target, at, type)
  })
  try { return run() } finally { links.mockRestore(); Object.defineProperty(process, 'platform', { value: platform }) }
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-carry-home-'))
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-carry-work-'))
  claude = path.join(home, '.claude')
  write(path.join(claude, 'settings.json'), {
    env: { ANTHROPIC_AUTH_TOKEN: 'sk-never-copied' },
    permissions: { deny: ['Read(.env)'] },
    enabledPlugins: { 'helper@market': true },
    hooks: { PreToolUse: [USER_HOOK], Stop: [USER_STOP] },
  })
  write(path.join(claude, 'CLAUDE.md'), 'Reply in Spanish.\n@RTK.md\n')
  write(path.join(claude, 'RTK.md'), 'Use rtk for git.\n@~/notes/extra.md\n@missing.md\n@CLAUDE.md\n')
  write(path.join(home, 'notes', 'extra.md'), 'Nested note.')
  write(path.join(claude, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\n---\n')
  write(path.join(claude, 'skills', 'beta', 'SKILL.md'), '---\nname: beta\n---\n')
  write(path.join(claude, 'skills', '.trash', 'old', 'SKILL.md'), 'x')
  write(path.join(claude, 'agents', 'reviewer.md'), 'x')
  write(path.join(claude, 'commands', 'ship.md'), 'x')
})

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(work, { recursive: true, force: true })
})

describe('reading the carried scope', () => {
  it('inlines CLAUDE.md imports relative to each file and ~/, skipping cycles and missing files', () => {
    const text = renderMemoryFile(path.join(claude, 'CLAUDE.md'), home)!
    expect(text).toContain('Reply in Spanish.')
    expect(text.indexOf('Use rtk for git.')).toBeGreaterThan(text.indexOf('Reply in Spanish.'))
    expect(text).toContain('Nested note.')
    expect(text.match(/Reply in Spanish\./g)).toHaveLength(1)
  })

  it('carries hooks, enabled plugins and instructions for Claude; nothing for Codex (native)', () => {
    const scope = readCarriedScope(claudeAdapter.userEnvironment, location())!
    expect(scope.root).toBe(claude)
    expect(scope.children).toEqual(['skills', 'agents', 'commands'])
    expect(scope.settings).toEqual({ hooks: { PreToolUse: [USER_HOOK], Stop: [USER_STOP] }, enabledPlugins: { 'helper@market': true } })
    expect(scope.instructions).toContain('Nested note.')
    expect(JSON.stringify(scope)).not.toContain('sk-never-copied')
    expect(readCarriedScope(codexAdapter.userEnvironment, location())).toBeNull()
    expect(overlayUserScope(codexAdapter.userEnvironment, location())).toBeUndefined()
  })
})

describe('the app-owned mission cwd', () => {
  const local = () => readJson(path.join(work, '.claude', 'settings.local.json'))

  it('chains the person\'s hooks beside the policy hook and the connectors\' deny-list, links their entries and writes their instructions', () => {
    updateClaudeLocalSettings(work, (settings) => ({ ...mergePolicyHook(settings, POLICY), deniedMcpServers: [{ serverName: 'tracker' }] }))
    const result = carryIntoAppOwnedDir(work, readCarriedScope(claudeAdapter.userEnvironment, location()))
    expect(result).toMatchObject({ linked: 4, settings: 'carried', instructions: true, warnings: [] })
    const settings = local()
    const pre = (settings.hooks as Record<string, unknown[]>).PreToolUse
    expect(JSON.stringify(pre)).toContain('specrails-policy-hook')
    expect(pre).toContainEqual(USER_HOOK)
    expect((settings.hooks as Record<string, unknown[]>).Stop).toEqual([USER_STOP])
    expect(settings.enabledPlugins).toEqual({ 'helper@market': true })
    expect(settings.deniedMcpServers).toEqual([{ serverName: 'tracker' }])
    expect(settings.env).toBeUndefined()
    expect(settings.permissions).toBeUndefined()
    expect(linkTarget(path.join(work, '.claude', 'skills', 'alpha'))).toBe(path.join(claude, 'skills', 'alpha'))
    for (const rel of ['agents/reviewer.md', 'commands/ship.md']) expect(fs.readFileSync(path.join(work, '.claude', rel), 'utf8'), rel).toBe('x')
    expect(fs.existsSync(path.join(work, '.claude', 'skills', '.trash'))).toBe(false)
    expect(fs.readFileSync(path.join(work, '.claude', 'rules', 'specrails-user-instructions.md'), 'utf8')).toContain('Reply in Spanish.')
  })

  it('is idempotent, survives a policy hook refresh, and follows the person\'s changes', () => {
    const scope = () => readCarriedScope(claudeAdapter.userEnvironment, location())
    updateClaudeLocalSettings(work, (settings) => mergePolicyHook(settings, POLICY))
    carryIntoAppOwnedDir(work, scope())
    const first = fs.readFileSync(path.join(work, '.claude', 'settings.local.json'), 'utf8')
    carryIntoAppOwnedDir(work, scope())
    expect(fs.readFileSync(path.join(work, '.claude', 'settings.local.json'), 'utf8')).toBe(first)
    // A new policy hook version replaces only its own entry: the person's hooks stay chained.
    updateClaudeLocalSettings(work, (settings) => mergePolicyHook(settings, POLICY.replace('-7.cjs', '-8.cjs')))
    expect((local().hooks as Record<string, unknown[]>).PreToolUse).toContainEqual(USER_HOOK)
    // The person removes a hook and a skill: the next turn drops exactly those.
    write(path.join(claude, 'settings.json'), { hooks: { Stop: [USER_STOP] } })
    fs.rmSync(path.join(claude, 'skills', 'beta'), { recursive: true })
    carryIntoAppOwnedDir(work, scope())
    const pre = (local().hooks as Record<string, unknown[]>).PreToolUse
    expect(pre).toHaveLength(1)
    expect(JSON.stringify(pre)).toContain('-8.cjs')
    expect(local().enabledPlugins).toBeUndefined()
    expect(fs.existsSync(path.join(work, '.claude', 'skills', 'beta'))).toBe(false)
  })

  it('never replaces an entry it did not make, and removes everything it carried when turned off', () => {
    write(path.join(work, '.claude', 'agents', 'reviewer.md'), 'mine')
    updateClaudeLocalSettings(work, (settings) => mergePolicyHook(settings, POLICY))
    carryIntoAppOwnedDir(work, readCarriedScope(claudeAdapter.userEnvironment, location()))
    expect(fs.readFileSync(path.join(work, '.claude', 'agents', 'reviewer.md'), 'utf8')).toBe('mine')
    carryIntoAppOwnedDir(work, null)
    expect(local()).toEqual(mergePolicyHook({}, POLICY))
    expect(fs.existsSync(path.join(work, '.claude', 'skills', 'alpha'))).toBe(false)
    expect(fs.existsSync(path.join(work, '.claude', 'rules', 'specrails-user-instructions.md'))).toBe(false)
    expect(fs.existsSync(path.join(work, APP_OWNED_SIDECAR))).toBe(false)
    expect(fs.readFileSync(path.join(work, '.claude', 'agents', 'reviewer.md'), 'utf8')).toBe('mine')
  })

  it('copies on Windows the single files that cannot be linked, and the copies follow the person', () => {
    const dir = path.join(work, 'cwd')
    const carry = (on = true) => withoutRights(() => carryIntoAppOwnedDir(dir, on ? readCarriedScope(claudeAdapter.userEnvironment, location()) : null))
    const theirs = path.join(claude, 'commands', 'ship.md'), copy = path.join(dir, '.claude', 'commands', 'ship.md')
    expect(carry()).toMatchObject({ linked: 4, warnings: [] })
    expect(linkTarget(path.join(dir, '.claude', 'skills', 'alpha'))).toBe(path.join(claude, 'skills', 'alpha'))
    expect(fs.lstatSync(copy).isSymbolicLink()).toBe(false)
    write(theirs, 'x, and what is new')
    expect(carry()).toMatchObject({ linked: 4, warnings: [] })
    expect(fs.readFileSync(copy, 'utf8')).toBe('x, and what is new')
    // One that they no longer have goes; one that somebody changed there stays as it is.
    fs.rmSync(path.join(claude, 'agents', 'reviewer.md'))
    fs.writeFileSync(copy, 'changed there')
    expect(carry()).toMatchObject({ linked: 2, warnings: [] })
    expect(fs.existsSync(path.join(dir, '.claude', 'agents', 'reviewer.md'))).toBe(false)
    fs.rmSync(copy)
    expect(carry()).toMatchObject({ linked: 3 })
    expect(carry(false)).toMatchObject({ linked: 0, warnings: [] })
    expect(fs.existsSync(copy)).toBe(false)
    expect(fs.existsSync(path.join(dir, ...APP_OWNED_SIDECAR.split('/')))).toBe(false)
    expect(fs.readFileSync(theirs, 'utf8')).toBe('x, and what is new')
  })

  it('the carrier follows the app setting and leaves native providers alone', () => {
    let enabled = true
    const carrier = new UserEnvironmentCarrier({ ...location(), provider: (id) => id === 'claude' ? claudeAdapter : codexAdapter, enabled: () => enabled })
    expect(carrier.missionCwd('codex', work)).toBeNull()
    expect(fs.existsSync(path.join(work, '.claude'))).toBe(false)
    expect(carrier.missionCwd('claude', work)?.settings).toBe('carried')
    enabled = false
    expect(carrier.missionCwd('claude', work)).toMatchObject({ linked: 0, settings: 'none', instructions: false })
    expect(fs.existsSync(path.join(work, '.claude', 'skills', 'alpha'))).toBe(false)
  })
})

describe('an Intent worktree (through the overlay)', () => {
  let source: string
  let worktree: string
  const overlayInput = () => ({
    worktreePath: worktree,
    sourceRoot: source,
    providerDir: '.claude',
    instructionsFilename: 'CLAUDE.md',
    policyHookCommand: POLICY,
    userScope: overlayUserScope(claudeAdapter.userEnvironment, location()),
  })
  const managed = () => readJson(path.join(worktree, ...MANAGED_LOCAL_SETTINGS.split('/')))

  beforeEach(() => {
    source = path.join(work, 'repo')
    worktree = path.join(work, 'wt')
    // The project's own kit: an `alpha` skill of its own (it wins over the person's) and local settings.
    write(path.join(source, '.claude', 'skills', 'alpha', 'SKILL.md'), 'project alpha')
    write(path.join(source, '.claude', 'settings.local.json'), { permissions: { allow: ['Bash(make)'] } })
    fs.mkdirSync(worktree, { recursive: true })
    const base = applyWorktreeOverlay(overlayInput())
    expect(base.warnings).toEqual([])
  })

  it('carries links, chained hooks, plugins and the instructions rule, all recorded as overlay-owned', () => {
    const result = carryIntoWorktree(worktree, '.claude', overlayUserScope(claudeAdapter.userEnvironment, location())!, readCarriedScope(claudeAdapter.userEnvironment, location()))
    expect(result.warnings).toEqual([])
    expect(result.settings).toBe('carried')
    expect(result.linked.sort()).toEqual(['.claude/agents/reviewer.md', '.claude/commands/ship.md', '.claude/skills/beta'])
    // The project's own alpha wins.
    expect(linkTarget(path.join(worktree, '.claude', 'skills', 'alpha'))).toBe(path.join(source, '.claude', 'skills', 'alpha'))
    const settings = managed()
    expect(settings.permissions).toEqual({ allow: ['Bash(make)'] })
    const pre = (settings.hooks as Record<string, unknown[]>).PreToolUse
    expect(JSON.stringify(pre)).toContain('specrails-policy-hook')
    expect(pre).toContainEqual(USER_HOOK)
    expect(settings.enabledPlugins).toEqual({ 'helper@market': true })
    expect(fs.readFileSync(path.join(worktree, ...USER_INSTRUCTIONS_RULE_PATH.split('/')), 'utf8')).toContain('Nested note.')
    const manifest = readOverlayManifest(path.join(worktree, OVERLAY_MANIFEST))!
    for (const rel of [...result.linked, USER_INSTRUCTIONS_RULE_PATH, MANAGED_LOCAL_SETTINGS]) expect(manifest.paths).toContain(rel)
    expect(manifest.carried).toEqual({ hooks: { PreToolUse: [USER_HOOK], Stop: [USER_STOP] }, enabledPlugins: { 'helper@market': true } })
    // Idempotent.
    const again = carryIntoWorktree(worktree, '.claude', overlayUserScope(claudeAdapter.userEnvironment, location())!, readCarriedScope(claudeAdapter.userEnvironment, location()))
    expect(again).toMatchObject({ linked: [], removed: [], settings: 'carried', warnings: [] })
  })

  it('a full overlay pass (hand-off, rails) recognises the carried entries as its own and returns to the baseline', () => {
    carryIntoWorktree(worktree, '.claude', overlayUserScope(claudeAdapter.userEnvironment, location())!, readCarriedScope(claudeAdapter.userEnvironment, location()))
    const pass = applyWorktreeOverlay(overlayInput())
    expect(pass.warnings).toEqual([])
    for (const rel of ['.claude/skills/beta', '.claude/agents/reviewer.md', '.claude/commands/ship.md', USER_INSTRUCTIONS_RULE_PATH]) {
      expect(fs.existsSync(path.join(worktree, ...rel.split('/')))).toBe(false)
      expect(pass.createdPaths).not.toContain(rel)
    }
    // Still the managed copy (policy hook refreshed), without the person's entries.
    expect(pass.createdPaths).toContain(MANAGED_LOCAL_SETTINGS)
    expect(managed()).toEqual(mergePolicyHook({ permissions: { allow: ['Bash(make)'] } }, POLICY))
    expect(readOverlayManifest(path.join(worktree, OVERLAY_MANIFEST))!.carried).toBeUndefined()
  })

  it('copies on Windows the single files that cannot be linked, as its own until somebody changes them', () => {
    const scope = overlayUserScope(claudeAdapter.userEnvironment, location())!
    const carry = (on = true) => withoutRights(() => carryIntoWorktree(worktree, '.claude', scope, on ? readCarriedScope(claudeAdapter.userEnvironment, location()) : null))
    const at = (rel: string) => path.join(worktree, ...rel.split('/'))
    const carried = ['.claude/agents/reviewer.md', '.claude/commands/ship.md', '.claude/skills/beta']
    const first = carry()
    expect(first.warnings).toEqual([])
    expect(first.linked.sort()).toEqual(carried)
    expect(fs.lstatSync(at('.claude/skills/beta')).isSymbolicLink()).toBe(true)
    expect(fs.lstatSync(at('.claude/commands/ship.md')).isSymbolicLink()).toBe(false)
    // What the project has keeps its place when its folder becomes a real one here.
    expect(fs.readFileSync(at('.claude/skills/alpha/SKILL.md'), 'utf8')).toBe('project alpha')
    expect(carry()).toMatchObject({ linked: [], removed: [], warnings: [] })
    write(path.join(claude, 'commands', 'ship.md'), 'what is new')
    expect(carry()).toMatchObject({ linked: ['.claude/commands/ship.md'], removed: [], warnings: [] })
    expect(fs.readFileSync(at('.claude/commands/ship.md'), 'utf8')).toBe('what is new')
    // A full pass takes it away, although the person changed theirs again.
    write(path.join(claude, 'commands', 'ship.md'), 'and newer')
    expect(withoutRights(() => applyWorktreeOverlay(overlayInput())).warnings).toEqual([])
    for (const rel of carried) expect(fs.existsSync(at(rel)), rel).toBe(false)
    // What an agent wrote in one of them is not ours to take away.
    carry()
    fs.writeFileSync(at('.claude/agents/reviewer.md'), 'the agent wrote this')
    expect(carry(false).removed).not.toContain('.claude/agents/reviewer.md')
    expect(fs.readFileSync(at('.claude/agents/reviewer.md'), 'utf8')).toBe('the agent wrote this')
    expect(fs.existsSync(at('.claude/commands/ship.md'))).toBe(false)
  })

  it('keeps the managed settings its own when the person changed their hooks between passes', () => {
    carryIntoWorktree(worktree, '.claude', overlayUserScope(claudeAdapter.userEnvironment, location())!, readCarriedScope(claudeAdapter.userEnvironment, location()))
    write(path.join(claude, 'settings.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'something else' }] }] } })
    const pass = applyWorktreeOverlay(overlayInput())
    expect(pass.warnings).toEqual([])
    expect(managed()).toEqual(mergePolicyHook({ permissions: { allow: ['Bash(make)'] } }, POLICY))
  })

  it('turning carrying off removes what was carried', () => {
    const scope = overlayUserScope(claudeAdapter.userEnvironment, location())!
    carryIntoWorktree(worktree, '.claude', scope, readCarriedScope(claudeAdapter.userEnvironment, location()))
    const off = carryIntoWorktree(worktree, '.claude', scope, null)
    expect(off.removed.sort()).toEqual(['.claude/agents/reviewer.md', '.claude/commands/ship.md', '.claude/skills/beta', USER_INSTRUCTIONS_RULE_PATH].sort())
    expect(off.settings).toBe('none')
    expect(managed()).toEqual(mergePolicyHook({ permissions: { allow: ['Bash(make)'] } }, POLICY))
    expect(readOverlayManifest(path.join(worktree, OVERLAY_MANIFEST))!.carried).toBeUndefined()
  })

  it('never touches local settings the checkout brings itself', () => {
    const checkout = path.join(work, 'own')
    write(path.join(checkout, '.claude', 'settings.local.json'), { hooks: {} })
    const result = carryIntoWorktree(checkout, '.claude', overlayUserScope(claudeAdapter.userEnvironment, location())!, readCarriedScope(claudeAdapter.userEnvironment, location()))
    expect(result.settings).toBe('not-managed')
    expect(readJson(path.join(checkout, '.claude', 'settings.local.json'))).toEqual({ hooks: {} })
  })
})
