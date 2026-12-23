/**
 * The app's own preferences as a document: the theme and the language, the limits of spending and how agents work. What is
 * about this computer (its port, its folders, its fonts) or secret is not in it. Absent means as Specrails comes, so two
 * computers where nobody touched anything agree. Every value enters by the rules of the screen that sets it.
 */
import os from 'os'
import type { DbInstance } from '../../../db'
import {
  AGENT_PUBLIC_GITHUB_REPOS_KEY, GLOBAL_ALLOW_SUBAGENTS_KEY, getAgentPublicGithubRepos, getDesktopSetting, getGlobalAllowSubagents, getGlobalSubagentRuntime, getMissionAgentInstructions,
  getSessionRenewal, setDesktopSetting, setGlobalSubagentRuntime, setMissionAgentInstructions, setSessionRenewal,
} from '../../../desktop-db'
import { hasAdapter } from '../../../providers/registry'
import { parseSessionRenewalSetting } from '../../../shared/session-renewal-settings'
import { LANGUAGE_ID_ALLOWLIST, THEME_ID_ALLOWLIST } from '../../../shared/ui-preferences'
import { CONCEPT_HINTS, DISCLOSURE_CONCEPTS, isInterfaceLevel } from '../../disclosure'
import { DESKTOP_CAP_KEYS } from '../../execution/adapters/budget-storage'
import { ATTENTION_PREFS_KEY, applyAttentionPrefsPatch, defaultAttentionPrefs, readAttentionPrefs } from '../../inbox/attention-prefs'
import { MISSION_CONNECTORS_SETTING_KEY, applyConnectorToggle, emptyConnectorSettings, parseConnectorSettings } from '../../missions/runtime/mission-connectors'
import { parseSubagentRuntimeSetting } from '../../project-settings'
import { TERMINAL_DEFAULTS, TERMINAL_SETTINGS_KEYS, patchDesktopTerminalSettings, getDesktopTerminalSettings, type TerminalSettings } from '../../terminals/runtime/terminal-settings'
import { parseUserEnvironmentSetting, validateUserEnvironmentPatch } from '../../user-environment/domain'
import type { Json, JsonObject } from '../domain/contract'
import { sameContent } from '../domain/merge'
import { isObject, keptValues, withKept, type KeptValue } from './kept-values'
import { createPortablePaths, eachText } from './portable'

const KEPT_KEY = 'cloud_kept_preferences'
/** What they say depends on the computer: its graphics, the fonts it has, a script with its paths. */
export const TERMINAL_OF_THIS_COMPUTER: ReadonlySet<string> = new Set<keyof TerminalSettings>(['renderMode', 'fontFamily', 'quickScript'])
/** The preferences whose parts are set one by one. */
const IN_PARTS = new Set([ATTENTION_PREFS_KEY, `${ATTENTION_PREFS_KEY}.categories`, MISSION_CONNECTORS_SETTING_KEY, `${MISSION_CONNECTORS_SETTING_KEY}.disabled`, 'user_environment'])

/** `read` gives undefined for what is as Specrails comes. `write` takes undefined to go back to it, and throws, or leaves out a part, for what this version does not accept. */
interface Preference { key: string; read(): Json | undefined; write(value: Json | undefined): void }

const refuse = (key: string): never => { throw new Error(`${key} is not valid here`) }
/** Without the parts that are as they come. */
function changedFrom(defaults: JsonObject, value: JsonObject): JsonObject | undefined {
  const changed = keptValues(value, defaults, () => true)
  return changed.length ? changed.reduce<JsonObject>((all, { path: [key, inner], value: part }) => ({ ...all, [key!]: inner === undefined ? part! : { ...(all[key!] as JsonObject | undefined), [inner]: part! } }), {}) : undefined
}

function preferencesOf(db: DbInstance): Preference[] {
  const get = (key: string): string | undefined => getDesktopSetting(db, key)
  const remove = (key: string): void => { db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key) }
  const parsed = (key: string): unknown => { try { return JSON.parse(get(key) ?? 'null') } catch { return undefined } }

  /** A word out of a few. `comes`: the one every install starts with; without it, none. */
  const choice = (key: string, accepts: (value: string) => boolean, comes?: string): Preference => ({
    key,
    read: () => { const value = get(key); return value === undefined || value === comes ? undefined : value },
    write: value => { if (value === undefined) { if (comes === undefined) remove(key); else setDesktopSetting(db, key, comes) } else setDesktopSetting(db, key, typeof value === 'string' && accepts(value) ? value : refuse(key)) },
  })
  const amount = (key: string, accepts: (value: number) => boolean, comes?: number): Preference => ({
    key,
    read: () => { const value = Number(get(key) ?? NaN); return Number.isFinite(value) && accepts(value) && value !== comes ? value : undefined },
    write: value => { if (value === undefined && comes === undefined) remove(key); else { const next = value ?? comes; setDesktopSetting(db, key, typeof next === 'number' && Number.isFinite(next) && accepts(next) ? String(next) : refuse(key)) } },
  })
  const flag = (key: string, read: () => boolean, comes: boolean): Preference => ({
    key,
    read: () => read() === comes ? undefined : !comes,
    write: value => setDesktopSetting(db, key, typeof (value ?? comes) === 'boolean' ? String(value ?? comes) : refuse(key)),
  })
  /** What the person has already seen or opened. */
  const seen = (key: string, known: readonly string[]): Preference => ({
    key,
    read: () => { const list = parsed(key); return Array.isArray(list) && list.length ? list as Json : undefined },
    write: value => { if (value === undefined) remove(key); else setDesktopSetting(db, key, Array.isArray(value) && value.every(item => known.includes(item as string)) ? JSON.stringify(value) : refuse(key)) },
  })

  return [
    choice('ui_theme', theme => THEME_ID_ALLOWLIST.has(theme), 'system'),
    choice('ui_language', language => LANGUAGE_ID_ALLOWLIST.has(language)),
    choice('summary_language', language => language === 'en' || language === 'es', 'en'),
    choice('interface_level', isInterfaceLevel),
    ...Object.values(DESKTOP_CAP_KEYS).map(key => amount(key, value => value > 0)),
    amount('summary_monthly_budget_usd', value => value >= 0, 5),
    flag(GLOBAL_ALLOW_SUBAGENTS_KEY, () => getGlobalAllowSubagents(db), true),
    flag(AGENT_PUBLIC_GITHUB_REPOS_KEY, () => getAgentPublicGithubRepos(db), false),
    seen('interface_revealed', DISCLOSURE_CONCEPTS),
    seen('interface_hints_seen', CONCEPT_HINTS),
    { key: 'mission_agent_instructions', read: () => getMissionAgentInstructions(db) || undefined, write: value => setMissionAgentInstructions(db, value ?? '') },
    {
      key: 'agent_subagent_runtime',
      read: () => (getGlobalSubagentRuntime(db) ?? undefined) as Json | undefined,
      write: value => { const runtime = parseSubagentRuntimeSetting(value ?? null); setGlobalSubagentRuntime(db, !runtime || hasAdapter(runtime.provider) ? runtime : refuse('agent_subagent_runtime')) },
    },
    { key: 'session_renewal', read: () => (getSessionRenewal(db) ?? undefined) as Json | undefined, write: value => setSessionRenewal(db, parseSessionRenewalSetting(value ?? null)) },
    {
      key: 'user_environment',
      read: () => parseUserEnvironmentSetting(get('user_environment')).carry ? undefined : { carry: false },
      write: value => { if (value === undefined) remove('user_environment'); else setDesktopSetting(db, 'user_environment', JSON.stringify(validateUserEnvironmentPatch({ carry: isObject(value) ? value.carry : undefined }))) },
    },
    {
      // Which projects are silent stays here: their ids mean nothing on another computer.
      key: ATTENTION_PREFS_KEY,
      read: () => { const { mutedProjects: _muted, ...prefs } = readAttentionPrefs(get(ATTENTION_PREFS_KEY)), { mutedProjects: _none, ...comes } = defaultAttentionPrefs(); return changedFrom(comes, prefs) },
      write: value => {
        let next = { ...defaultAttentionPrefs(), mutedProjects: readAttentionPrefs(get(ATTENTION_PREFS_KEY)).mutedProjects }
        const take = (patch: JsonObject): void => { try { next = applyAttentionPrefsPatch(next, patch) } catch { /* a part this version does not know */ } }
        const { mutedProjects: _muted, categories, ...parts } = isObject(value) ? value : {}
        for (const [name, part] of Object.entries(parts)) take({ [name]: part })
        for (const [name, part] of Object.entries(isObject(categories) ? categories : {})) take({ categories: { [name]: part } })
        setDesktopSetting(db, ATTENTION_PREFS_KEY, JSON.stringify(next))
      },
    },
    {
      key: MISSION_CONNECTORS_SETTING_KEY,
      read: () => changedFrom({ disabled: emptyConnectorSettings().disabled }, { disabled: parseConnectorSettings(get(MISSION_CONNECTORS_SETTING_KEY)).disabled }),
      write: value => {
        let next = emptyConnectorSettings()
        for (const [provider, names] of Object.entries(isObject(value) && isObject(value.disabled) ? value.disabled : {})) {
          try { next = (Array.isArray(names) ? names : []).reduce((settings, name) => applyConnectorToggle(settings, { provider, name, enabled: false }), next) } catch { /* a provider this version does not know */ }
        }
        setDesktopSetting(db, MISSION_CONNECTORS_SETTING_KEY, JSON.stringify(next))
      },
    },
    ...TERMINAL_SETTINGS_KEYS.filter(field => !TERMINAL_OF_THIS_COMPUTER.has(field)).map((field): Preference => ({
      key: `terminal.${field}`,
      read: () => { const value = getDesktopTerminalSettings(db)[field]; return value === TERMINAL_DEFAULTS[field] ? undefined : value },
      write: value => { patchDesktopTerminalSettings(db, { [field]: value ?? TERMINAL_DEFAULTS[field] }) },
    })),
  ]
}

export function createAppPreferences({ desktopDb, changed }: { desktopDb: DbInstance; /** The keys of `desktop_settings` that say something else now. */ changed: (keys: string[]) => void }): { read(): JsonObject; write(content: JsonObject): void } {
  const preferences = preferencesOf(desktopDb)
  /** What is written for every agent may name folders of the person. */
  const portable = createPortablePaths([], os.homedir())
  /** What a newer Specrails wrote may be understood since this one was updated: it is tried once. */
  let tried = false

  const here = (): JsonObject => Object.fromEntries(preferences.flatMap(({ key, read }) => { const value = read(); return value === undefined ? [] : [[key, eachText(value, text => portable(text))]] }))
  const kept = (): KeptValue[] => { try { return JSON.parse(getDesktopSetting(desktopDb, KEPT_KEY) ?? '[]') as KeptValue[] } catch { return [] } }
  function write(content: JsonObject): void {
    const before = here()
    for (const { key, write: apply } of preferences) {
      if (sameContent(before[key], content[key])) continue
      try { apply(content[key]) } catch { /* it stays as it was here, and is kept below */ }
    }
    const after = here()
    const left = keptValues(content, after, path => IN_PARTS.has(path.join('.')))
    if (left.length || kept().length) setDesktopSetting(desktopDb, KEPT_KEY, JSON.stringify(left))
    const keys = preferences.map(({ key }) => key).filter(key => !sameContent(before[key], after[key]))
    if (keys.length) changed(keys)
  }
  return {
    read: () => {
      const left = kept()
      if (left.length && !tried) { tried = true; write(withKept(here(), left)) }
      return withKept(here(), left.length ? kept() : left)
    },
    write,
  }
}
