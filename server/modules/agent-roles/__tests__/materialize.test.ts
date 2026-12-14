import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeAdapter } from '../../../providers/claude-adapter'
import { GENERATED_HANDOFF_PATH, OVERLAY_MANIFEST, applyWorktreeOverlay, isDesktopGeneratedPath, readOverlayManifest } from '../../../worktree-overlay'
import { INTENT_HANDOFF_FILE } from '../../missions/runtime/agent-flow-prompt'
import { resolveAgentRoles, type SessionRoleSupport } from '../domain'
import { materializeSessionRoles } from '../adapters/materialize'

const support = claudeAdapter.sessionRoles as SessionRoleSupport
const catalog = claudeAdapter.modelCatalog().map((entry) => entry.value)
const resolve = (routing: 'inherit' | 'tiered', project: Parameters<typeof resolveAgentRoles>[0]['project'] = null) =>
  resolveAgentRoles({ mission: { provider: 'claude', model: 'opus', effort: 'high' }, support, catalog, routing, project, override: null })

let dir: string
let source: string
let worktree: string

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-roles-')))
  source = path.join(dir, 'workspace')
  worktree = path.join(dir, 'worktree')
  fs.mkdirSync(path.join(source, '.claude', 'agents'), { recursive: true })
  fs.writeFileSync(path.join(source, '.claude', 'agents', 'sr-developer.md'), 'framework role')
  fs.mkdirSync(worktree, { recursive: true })
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const overlay = () => applyWorktreeOverlay({ worktreePath: worktree, sourceRoot: source, providerDir: '.claude', instructionsFilename: 'CLAUDE.md' })

describe('materializeSessionRoles', () => {
  it('shares the handoff path with the persona and reserves only Desktop paths', () => {
    expect(GENERATED_HANDOFF_PATH).toBe(INTENT_HANDOFF_FILE)
    expect(isDesktopGeneratedPath('.claude/agents/custom-sr-verifier.md')).toBe(true)
    expect(isDesktopGeneratedPath('.codex/agents/custom-sr-runner.toml')).toBe(true)
    expect(isDesktopGeneratedPath('.claude/agents/custom-mine.md')).toBe(false)
    expect(isDesktopGeneratedPath('src/index.ts')).toBe(false)
  })

  it('writes into the worktree, never through an overlay link into the source, and stays commit-excluded', () => {
    overlay()
    // The single-source overlay linked the whole agents directory.
    expect(fs.lstatSync(path.join(worktree, '.claude', 'agents')).isSymbolicLink()).toBe(true)

    const result = materializeSessionRoles({ dir: worktree, support, resolved: resolve('tiered'), handoff: true })
    expect(result.warnings).toEqual([])
    expect(result.written.sort()).toEqual(['.claude/agents/custom-sr-builder.md', '.claude/agents/custom-sr-runner.md', '.claude/agents/custom-sr-verifier.md', GENERATED_HANDOFF_PATH].sort())
    // The directory became local; the source keeps only its own files.
    expect(fs.lstatSync(path.join(worktree, '.claude', 'agents')).isSymbolicLink()).toBe(false)
    expect(fs.readdirSync(path.join(source, '.claude', 'agents'))).toEqual(['sr-developer.md'])
    expect(fs.lstatSync(path.join(worktree, '.claude', 'agents', 'sr-developer.md')).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(path.join(worktree, '.claude', 'agents', 'custom-sr-verifier.md'), 'utf8')).toContain('model: sonnet')

    // A later overlay pass (the hand-off freeze) keeps every generated file excluded from the commit.
    const again = overlay()
    for (const rel of result.written) expect(again.createdPaths).toContain(rel)
    expect(again.createdPaths).toContain('.claude/agents/sr-developer.md')
    expect(readOverlayManifest(path.join(worktree, OVERLAY_MANIFEST))?.paths).not.toContain('.claude/agents')
  })

  it('updates roles in place, keeps the agent\'s handoff note, and removes a disabled role', () => {
    materializeSessionRoles({ dir: worktree, support, resolved: resolve('tiered'), handoff: true })
    fs.writeFileSync(path.join(worktree, GENERATED_HANDOFF_PATH), '# Intent handoff\n\n## Plan state\n- step 2 of 4\n')
    const next = materializeSessionRoles({ dir: worktree, support, resolved: resolve('inherit', { runner: { enabled: false } }), handoff: true })
    expect(next.removed).toEqual(['.claude/agents/custom-sr-runner.md'])
    expect(fs.existsSync(path.join(worktree, '.claude', 'agents', 'custom-sr-runner.md'))).toBe(false)
    expect(fs.readFileSync(path.join(worktree, '.claude', 'agents', 'custom-sr-verifier.md'), 'utf8')).toContain('model: inherit')
    expect(fs.readFileSync(path.join(worktree, GENERATED_HANDOFF_PATH), 'utf8')).toContain('step 2 of 4')
    // Idempotent.
    expect(materializeSessionRoles({ dir: worktree, support, resolved: resolve('inherit', { runner: { enabled: false } }), handoff: true }).written).toEqual([])
  })

  it('never overwrites a file the checkout owns', () => {
    fs.mkdirSync(path.join(worktree, '.claude', 'agents'), { recursive: true })
    fs.writeFileSync(path.join(worktree, '.claude', 'agents', 'custom-sr-builder.md'), 'the team\'s own builder')
    const result = materializeSessionRoles({ dir: worktree, support, resolved: resolve('inherit') })
    expect(result.warnings.join()).toContain('belongs to the checkout')
    expect(fs.readFileSync(path.join(worktree, '.claude', 'agents', 'custom-sr-builder.md'), 'utf8')).toBe('the team\'s own builder')
    expect(readOverlayManifest(path.join(worktree, OVERLAY_MANIFEST))?.paths).not.toContain('.claude/agents/custom-sr-builder.md')
  })

  it('writes only the handoff note for a provider without helper agents', () => {
    const result = materializeSessionRoles({ dir: worktree, support: null, resolved: null, handoff: true })
    expect(result.written).toEqual([GENERATED_HANDOFF_PATH])
  })

  it('with the scribe on, writes the session decisions and seeds its sync record as overlay-owned files; removes the decisions when it is off', () => {
    const on = resolve('inherit', { scribe: { enabled: true } })
    const first = materializeSessionRoles({ dir: worktree, support, resolved: on, handoff: true, scribe: { decisions: '# Decisions of this session\n\n- D-001 keep it\n' } })
    expect(first.warnings).toEqual([])
    expect(fs.readFileSync(path.join(worktree, '.specrails/intent-decisions.md'), 'utf8')).toContain('- D-001 keep it')
    expect(fs.readFileSync(path.join(worktree, '.specrails/spec-sync.json'), 'utf8')).toBe('{}\n')
    expect(fs.existsSync(path.join(worktree, '.claude/agents/custom-sr-scribe.md'))).toBe(true)
    const manifest = readOverlayManifest(path.join(worktree, OVERLAY_MANIFEST))!
    for (const rel of ['.specrails/intent-decisions.md', '.specrails/spec-sync.json', '.claude/agents/custom-sr-scribe.md']) expect(manifest.paths, rel).toContain(rel)
    for (const rel of ['.specrails/intent-decisions.md', '.specrails/spec-sync.json']) expect(isDesktopGeneratedPath(rel), rel).toBe(true)

    // The scribe filled its record; a new decision arrived: the decisions are rewritten, the record is kept.
    fs.writeFileSync(path.join(worktree, '.specrails/spec-sync.json'), '{"schemaVersion":1,"change":"c","startedAt":"2026-01-01T00:00:00Z"}')
    materializeSessionRoles({ dir: worktree, support, resolved: on, handoff: true, scribe: { decisions: '# Decisions of this session\n\n- D-001 keep it\n- D-002 and this\n' } })
    expect(fs.readFileSync(path.join(worktree, '.specrails/intent-decisions.md'), 'utf8')).toContain('- D-002 and this')
    expect(fs.readFileSync(path.join(worktree, '.specrails/spec-sync.json'), 'utf8')).toContain('"change":"c"')

    // Turned off: the role file and the decisions go; nothing else of the session is touched.
    materializeSessionRoles({ dir: worktree, support, resolved: resolve('inherit'), handoff: true })
    expect(fs.existsSync(path.join(worktree, '.claude/agents/custom-sr-scribe.md'))).toBe(false)
    expect(fs.existsSync(path.join(worktree, '.specrails/intent-decisions.md'))).toBe(false)
    expect(fs.existsSync(path.join(worktree, '.claude/agents/custom-sr-builder.md'))).toBe(true)
  })
})
