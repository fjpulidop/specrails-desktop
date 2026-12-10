/**
 * Per-run host facts in recipe prompts.
 *
 * A recipe graph is built once per Core capability set and may be stored (a seeded or edited
 * built-in), so it cannot know what the host provisioned for one particular run. A prompt names
 * such a fact with a `{{host:<name>}}` token and `compileLoopToDefinition` replaces it at launch
 * with the text for that run. Desktop resolves the token itself: it never reaches Core, so it
 * needs no Core capability.
 */

/** What the launch knows about the host for this run. Omitted fields keep the default text. */
export interface HostRunFacts {
  /** Whether the run's processes receive `$SPECRAILS_BROWSE` (the headless browser tool).
   *  Unknown (undefined) reads as available: previews and samples describe the normal case. */
  browserToolAvailable?: boolean
}

/** Run-log line of a run whose processes get no browser tool: its visual checks go to the person. */
export const BROWSER_TOOL_UNAVAILABLE_LINE = '[runtime] browser tool unavailable: no agent in this run can look at rendered UI ($SPECRAILS_BROWSE is not set); visual checks go to the person.\n'

/** Tolerant reader for the facts a run froze (`loop_runs.runtime_metadata_json.hostFacts`); null when none were recorded. */
export function readHostRunFacts(value: unknown): HostRunFacts | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const available = (value as Record<string, unknown>).browserToolAvailable
  return typeof available === 'boolean' ? { browserToolAvailable: available } : null
}

/** Architect: how the run checks UI and visual behaviour. */
export const HOST_BROWSER_PLAN_TOKEN = '{{host:browser-plan}}'
/** Reviewer: what a visual human check means in a run that had no browser tool. */
export const HOST_BROWSER_REVIEW_TOKEN = '{{host:browser-review}}'

/** The run has the browser tool: visual obligations are the run's own work. */
export const BROWSER_PLAN_AVAILABLE = 'Every task must be completable AND checkable by the run itself: with commands, or for UI and visual behaviour with the headless browser tool the developer has ($SPECRAILS_BROWSE: screenshots at chosen viewports, console errors and page text, which the developer reads), so a visual obligation names how the run checks it (for example a browser-tool screenshot at desktop and narrow viewports). A canvas or WebGL scene is pixels, not DOM: page text never contains what it draws (a score, a sprite), so check it with screenshots you judge and with --eval of state the code exposes for tests (for example window.__game.score), never with a page-text match.'

/** The launcher could not be provisioned: a plan with a browser-only task leaves the developer
 *  with work no agent can do, and the run stalls on its unticked task. Such a check goes to the
 *  person through the human-check rule that follows this text in the architect prompt. */
export const BROWSER_PLAN_UNAVAILABLE = 'Every task must be completable AND checkable by the run itself with commands. This run has NO headless browser tool ($SPECRAILS_BROWSE is not set): no agent in this run can open a page, take a screenshot or look at rendered UI, so never write a task, and never propose a verification command, that needs one. Prove UI and visual behaviour with what a command can assert using tools the repository already has (unit, component or DOM tests, an end-to-end suite the repository already runs, state the code exposes for tests). What only looking at the rendered result can settle (layout, appearance at a viewport, a canvas or WebGL scene) is a check only a person can make in this run: it follows the human-check rule below, worded so the person knows what to open and what to look at.'

export const BROWSER_REVIEW_AVAILABLE = ''
export const BROWSER_REVIEW_UNAVAILABLE = ' This run had no headless browser tool ($SPECRAILS_BROWSE was not set), so no agent could look at rendered UI: a visual check the plan handed to the person is legitimate, and a missing screenshot or browser evidence is never an issue.'

const HOST_FACT_TEXT: Record<string, (facts: HostRunFacts) => string> = {
  'browser-plan': facts => facts.browserToolAvailable === false ? BROWSER_PLAN_UNAVAILABLE : BROWSER_PLAN_AVAILABLE,
  'browser-review': facts => facts.browserToolAvailable === false ? BROWSER_REVIEW_UNAVAILABLE : BROWSER_REVIEW_AVAILABLE,
}

/** Matches one `{{host:<name>}}` token; the compiler adds it to its own template pattern. */
export const HOST_FACT_TOKEN_SOURCE = String.raw`host:[a-z][a-z0-9-]*`

/** Text of a `{{host:<name>}}` token for this run. An unknown name resolves to '' (the literal
 *  token never reaches the model, the same stance as `{{const:*}}`). */
export function resolveHostFact(token: string, facts: HostRunFacts = {}): string {
  const name = /^\{\{\s*host:([a-z][a-z0-9-]*)\s*\}\}$/.exec(token)?.[1]
  return name && Object.prototype.hasOwnProperty.call(HOST_FACT_TEXT, name) ? HOST_FACT_TEXT[name]!(facts) : ''
}
