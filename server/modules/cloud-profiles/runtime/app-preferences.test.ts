import { beforeEach, describe, expect, it } from 'vitest'
import os from 'os'
import path from 'path'
import type { DbInstance } from '../../../db'
import { getDesktopSetting, getGlobalSubagentRuntime, initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import '../../../providers'
import { ATTENTION_PREFS_KEY, readAttentionPrefs } from '../../inbox/attention-prefs'
import { getDesktopTerminalSettings, patchDesktopTerminalSettings } from '../../terminals/runtime/terminal-settings'
import type { JsonObject } from '../domain/contract'
import { createAppPreferences } from './app-preferences'

const CHOSEN: JsonObject = {
  ui_theme: 'dracula', ui_language: 'es', summary_language: 'es', interface_level: 'full', desktop_daily_budget_usd: 20, summary_monthly_budget_usd: 0,
  agent_allow_subagents: false, agent_public_github_repos: true, interface_revealed: ['rails'], interface_hints_seen: ['mission'], mission_agent_instructions: 'Speak plainly.',
  agent_subagent_runtime: { provider: 'codex', model: 'gpt-5.5', effort: null }, user_environment: { carry: false }, 'terminal.fontSize': 16, 'terminal.copyOnSelect': true,
  session_renewal: { mode: 'off' }, [ATTENTION_PREFS_KEY]: { sound: true, categories: { failed: false } }, mission_connectors: { disabled: { claude: ['figma'] } },
}
let changed: string[][], db: DbInstance
const open = (on = db) => createAppPreferences({ desktopDb: on, changed: keys => { changed.push([...keys].sort()) } })
beforeEach(() => { changed = []; db = initDesktopDb(':memory:') })

/** What `content` says once this version has had its say about it. */
function accepted(content: JsonObject): JsonObject { open().write(content); return open().read() }

describe('the preferences of the app', () => {
  it('say nothing while nobody has touched anything', () => {
    expect(open().read()).toEqual({})
    open().write({})
    expect(changed).toEqual([])
  })

  it('are the same on another computer, and only what changed is told', () => {
    expect(accepted(CHOSEN)).toEqual(CHOSEN)
    expect(changed).toEqual([Object.keys(CHOSEN).sort()])
    expect(getDesktopSetting(db, 'cloud_kept_preferences')).toBeUndefined()
    const other = initDesktopDb(':memory:'), there = open(other)
    there.write(open().read())
    expect(there.read()).toEqual(CHOSEN)
    changed = []
    there.write(CHOSEN)
    expect(changed).toEqual([])
    there.write({ ...CHOSEN, ui_theme: 'system-of-tomorrow', ui_language: 'fr' })
    expect(changed).toEqual([['ui_language']])
    // Gone from there: as Specrails comes.
    const { ui_theme: _theme, agent_subagent_runtime: _runtime, 'terminal.fontSize': _size, ...rest } = CHOSEN
    there.write(rest)
    expect(there.read()).toEqual(rest)
    expect(getGlobalSubagentRuntime(other)).toBeNull()
  })

  it('leave here what is of this computer', () => {
    patchDesktopTerminalSettings(db, { fontFamily: 'Mine', quickScript: '/Users/ana/run.sh', fontSize: 14 })
    setDesktopSetting(db, ATTENTION_PREFS_KEY, JSON.stringify({ ...readAttentionPrefs(undefined), mutedProjects: ['project-1'] }))
    setDesktopSetting(db, 'cloud_enabled', 'true')
    expect(open().read()).toEqual({ 'terminal.fontSize': 14 })
    open().write({ 'terminal.fontSize': 18, 'terminal.fontFamily': 'Theirs' })
    expect(getDesktopTerminalSettings(db)).toMatchObject({ fontFamily: 'Mine', quickScript: '/Users/ana/run.sh', fontSize: 18 })
    expect(readAttentionPrefs(getDesktopSetting(db, ATTENTION_PREFS_KEY)).mutedProjects).toEqual(['project-1'])
  })

  it('do not name the person in what every agent is told', () => {
    setDesktopSetting(db, 'mission_agent_instructions', `Read ${path.join(os.homedir(), 'notes', 'style.md')} first.`)
    const said = open().read()
    expect(said).toEqual({ mission_agent_instructions: 'Read ~/notes/style.md first.' })
    // Said again by another computer, here it stays as it was written.
    open().write(said)
    expect(changed).toEqual([])
    expect(getDesktopSetting(db, 'mission_agent_instructions')).toContain(os.homedir())
  })

  it('keep what this version cannot accept, apply the rest, and let the person decide', () => {
    const odd: JsonObject = { ui_theme: 'aurora-9', ui_language: 'de', agent_subagent_runtime: { provider: 'from-the-future', model: 'x' }, summary_monthly_budget_usd: -3, 'terminal.fontSize': 9000, newer: { a: 1 }, session_renewal: 'often', mission_connectors: { disabled: { 'from-the-future': ['x'] } }, [ATTENTION_PREFS_KEY]: { hologram: true } }
    expect(accepted(odd)).toEqual(odd)
    expect(changed).toEqual([['ui_language']])
    expect(getDesktopSetting(db, 'ui_language')).toBe('de')
    expect(getGlobalSubagentRuntime(db)).toBeNull()
    setDesktopSetting(db, 'ui_theme', 'dracula')
    expect(open().read()).toEqual({ ...odd, ui_theme: 'dracula' })
    // Taken away elsewhere, it is not kept any more.
    open().write({ ui_language: 'de' })
    expect(open().read()).toEqual({ ui_language: 'de' })
  })

  it('apply what was kept once this version understands it', () => {
    setDesktopSetting(db, 'cloud_kept_preferences', JSON.stringify([{ path: ['ui_language'], value: 'it' }, { path: ['later'], value: 1 }]))
    expect(open().read()).toEqual({ ui_language: 'it', later: 1 })
    expect(getDesktopSetting(db, 'ui_language')).toBe('it')
    expect(changed).toEqual([['ui_language']])
  })
})
