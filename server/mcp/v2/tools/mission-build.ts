/**
 * What the agent that builds a Spec sends through `specrails_mission` and reads back: the forms
 * of decide, amend, prove, review, verify and deliver, read generously, and the words of their answers. One
 * call can carry several of each. Pure: the calls are made in mission-spec.ts.
 */
import type { AmendmentInput, DecisionInput, ProofInput } from '../../../modules/harness/runtime/build-service'
import { deliverySummary, type DeliveryAnswer } from '../../../modules/harness/domain/delivery-answer'
import { toolResponse } from '../../tools/envelope'

type Row = Record<string, unknown>
/** The form of a call could not be read: says so, with how to send it. */
export type Refuse = (problem: string) => never
export interface Checkout { id: string; name: string; path?: string }

/** How each of these actions is sent: shown whenever a call cannot be read. */
export const HOW_TO_BUILD = {
  decide: "specrails_mission({ action: 'decide', input: { text: 'what you decided', reason: 'why', criteria: ['C1'] } }) (optional: criteria; outsideSpec: true; replaces: ['D3'], the earlier ones it takes the place of; beforePublishing: true, when something only the person can give stays empty; words: what the person wrote, copied, when they asked for it; several at once: input: { decisions: [{ text, reason }] })",
  amend: "specrails_mission({ action: 'amend', input: { change: 'changed', criterion: 'C2', text: 'the new wording', reason: 'why' } }) (change: added | changed | retired; added needs text and no criterion; retired needs no text; replaces: ['D3'], the decisions that do not hold with it; words: what the person wrote, copied, when they asked for it; several at once: input: { amendments: [{ change, criterion, text }], reason, words }; spec: its id, when it is not the one you build)",
  prove: "specrails_mission({ action: 'prove', input: { proofs: [{ command: 'the command line that runs the tests', shows: { C1: 'the name of the test that shows it', C2: ['one test', 'another'] } }, { criterion: 'C3', artifact: 'path/to/file', note: 'what it shows' }, { criterion: 'C4', note: 'where the person should look and what should be seen' }] } }) (one alone: input: { criterion: 'C1', command: 'the command line that runs that test' })",
  review: "specrails_mission({ action: 'review', input: { proofs: [as in prove], decisions: [{ text: 'what you decided', reason: 'why' }] } }) (all optional: what you know by now, and deliver need not be told again)",
  deliver: "specrails_mission({ action: 'deliver', input: { proofs: [as in prove], decisions: [{ text: 'what you decided', reason: 'why' }], left: [{ id: 'R2', reason: 'why it stays as it is' }] } }) (all optional: only what you have not sent yet), or input: { confirmed: true, words: 'what the person wrote' } once they said yes",
} as const

/** How long one of these calls waits for its work: a tool call of an agent's own session takes this long and more. */
export const WORK_WAIT = { waitMs: 240_000, timeoutMs: 270_000 }

const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
export const str = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
/** Ids, as a list or in one line. */
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value : str(value).split(/[\s,]+/)).map(item => str(item)).filter(Boolean)
/** The first of these fields that says something. */
export const first = (input: Row, keys: readonly string[]): string => { for (const key of keys) { const value = str(input[key]); if (value) return value } return '' }

// ── A command, however it was written ───────────────────────────────────────────────────────

/** A command line as its words: quotes group, a backslash keeps the next character. On Windows it separates folders, and only keeps a quote or a space. */
export function commandWords(line: string, platform: NodeJS.Platform = process.platform): string[] {
  const words: string[] = []
  const keeps = (next: string, quoted: boolean): boolean => platform === 'win32' ? next === '"' || (!quoted && /['\s]/.test(next)) : !quoted || '"\\$`'.includes(next)
  let word = '', quote: string | null = null, open = false
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!
    if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && index + 1 < line.length && keeps(line[index + 1]!, true)) word += line[++index]
      else word += char
    } else if (char === '"' || char === "'") { quote = char; open = true }
    else if (char === '\\' && index + 1 < line.length && keeps(line[index + 1]!, false)) { word += line[++index]; open = true }
    else if (/\s/.test(char)) { if (open || word) { words.push(word); word = ''; open = false } }
    else { word += char; open = true }
  }
  if (open || word) words.push(word)
  return words
}
/** What only a shell gives a line: pipes, sequences, redirections, substitutions, variables. */
const NEEDS_SHELL = /[|&;<>`]|\$[({A-Za-z_]/
const inShell = (line: string): string[] => NEEDS_SHELL.test(line) ? (process.platform === 'win32' ? ['cmd', '/d', '/s', '/c', line] : ['sh', '-c', line]) : commandWords(line)

type ProofLine = NonNullable<ProofInput['command']>
/** One word as a shell reads it back. */
const quoted = (word: string, platform: NodeJS.Platform): string => platform === 'win32' ? (/[\s&|<>^"()]/.test(word) || !word ? `"${word.replace(/"/g, '\\"')}"` : word) : /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
const lineOf = ({ command, args = [] }: ProofLine, platform: NodeJS.Platform): string => {
  const isShell = platform === 'win32' ? command === 'cmd' && args.length === 4 && args[2] === '/c' : command === 'sh' && args.length === 2 && args[0] === '-c'
  return isShell ? args.at(-1)! : [command, ...args].map(word => quoted(word, platform)).join(' ')
}
/** Several commands as one, which passes when all of them do, each from its own folder. */
export function together(commands: readonly ProofLine[], platform: NodeJS.Platform = process.platform): ProofLine {
  const [head] = commands, isOneFolder = commands.every(({ cwd }) => cwd === head!.cwd)
  const parts = commands.map(one => {
    // A remark at the end of a line would take the bracket with it.
    const line = lineOf(one, platform), end = platform !== 'win32' && line.includes('#') ? '\n' : ''
    if (isOneFolder || !one.cwd) return `(${line}${end})`
    return platform === 'win32' ? `(pushd ${quoted(one.cwd, platform)} && ${line} && popd)` : `(cd ${quoted(one.cwd, platform)} && ${line}${end})`
  }).join(' && ')
  const [command, ...args] = platform === 'win32' ? ['cmd', '/d', '/s', '/c', parts] : ['sh', '-c', parts]
  return { repositoryId: head!.repositoryId, command: command!, args, ...(isOneFolder && head!.cwd ? { cwd: head!.cwd } : {}) }
}

/** The command of a proof, however the agent wrote it, as the executable and its arguments in one repository of the Spec. `input`: what it came in, which may name the repository. */
export function proofCommand(given: unknown, input: Row, repositories: readonly Checkout[], refuse: Refuse): NonNullable<ProofInput['command']> | undefined {
  if (given === undefined || given === null || given === '') return undefined
  const object = isRow(given) ? given : {}
  let words: string[]
  if (typeof given === 'string') words = inShell(given)
  else if (Array.isArray(given)) words = given.map(item => String(item))
  else {
    const head = str(object.command) || str(object.cmd) || str(object.executable)
    const args = Array.isArray(object.args) ? object.args.map(item => String(item)) : typeof object.args === 'string' ? commandWords(object.args) : []
    // An executable written with its arguments in one piece.
    words = args.length || !/\s/.test(head) ? [head, ...args] : inShell(head)
  }
  words = words.filter((word, index) => index > 0 || word)
  if (!words.length || !words[0]) refuse('The command of the proof is empty.')
  const named = str(object.repositoryId) || str(object.repository) || str(object.repo) || first(input, ['repository', 'repositoryId', 'repo'])
  const known = repositories.map(item => item.name).join(', ')
  let repository: Checkout | undefined = repositories[0]
  if (named) {
    repository = repositories.find(item => item.id === named) ?? repositories.find(item => item.name.toLowerCase() === named.toLowerCase()) ?? (repositories.length === 1 ? repositories[0] : undefined)
    if (!repository && repositories.length) refuse(`This Spec has no repository "${named}". Its repositories: ${known}. Name one of them in repository, beside the command.`)
  } else if (repositories.length > 1) refuse(`This Spec works in several repositories (${known}): say in repository, beside the command, which one it runs in.`)
  if (!repository) return refuse('This Spec has no checkout to run a proof in.')
  const cwd = str(object.cwd) || str(input.cwd)
  return { repositoryId: repository.id, command: words[0]!, args: words.slice(1), ...(cwd ? { cwd } : {}) }
}

// ── Proofs and decisions, one or several ────────────────────────────────────────────────────

/** The criteria an entry shows, each with the name of the test that shows it when it says one. */
function shownBy(entry: Row): Array<{ criterionId: string; test: string }> {
  const { shows } = entry, alone = first(entry, ['criterion', 'criterionId', 'id'])
  const several = shows ?? entry.criteria
  if (isRow(several)) return Object.entries(several).map(([criterionId, test]) => ({ criterionId, test: Array.isArray(test) ? test.map(str).filter(Boolean).join('; ') : str(test) }))
  const list = Array.isArray(several) ? several : typeof several === 'string' ? several.split(',') : []
  const named = list.flatMap(item => isRow(item) ? [{ criterionId: first(item, ['criterion', 'criterionId', 'id']), test: first(item, ['test', 'name', 'by']) }] : [{ criterionId: str(item), test: '' }]).filter(item => item.criterionId)
  return named.length ? named : alone ? [{ criterionId: alone, test: '' }] : []
}

function proofOf(entry: Row, around: Row, repositories: readonly Checkout[], refuse: Refuse): ProofInput[] {
  const shown = shownBy(entry)
  if (!shown.length) refuse('A proof says which criterion it proves.')
  const given = entry.command ?? entry.test ?? entry.run, artifact = first(entry, ['artifact', 'file', 'path']), note = str(entry.note)
  const stated = str(entry.kind).toLowerCase()
  const kind = stated === 'test' || stated === 'evidence' || stated === 'note' ? stated : given ? 'test' : artifact ? 'evidence' : note ? 'note' : ''
  if (!kind) refuse('A proof is a test (a command that must pass), an evidence (a file that shows it) or a note for the person.')
  const command = proofCommand(given, { ...around, ...entry }, repositories, refuse)
  if (kind === 'test' && !command) refuse('A test proof needs the command that runs it.')
  // Beside a command, `test` is the name of the one that shows it.
  const named = entry.command !== undefined ? str(entry.test) : ''
  return shown.map(({ criterionId, test }) => { const says = test || named || note; return { criterionId, kind: kind as ProofInput['kind'], ...(command ? { command } : {}), ...(artifact ? { artifact } : {}), ...(says ? { note: says } : {}) } })
}

/**
 * A criterion has one proof, and several entries may each bring a part of it (another test of the same command, a file
 * beside the test): they are put together. Several commands are run one after another, and all have to pass; of several
 * files the first is the proof and its note names the others.
 */
function onePerCriterion(proofs: readonly ProofInput[], refuse: Refuse): ProofInput[] {
  const parts = new Map<string, ProofInput[]>()
  for (const proof of proofs) parts.set(proof.criterionId, [...parts.get(proof.criterionId) ?? [], proof])
  return [...parts].map(([criterionId, given]) => {
    if (given.length === 1) return given[0]!
    const commands = [...new Map(given.flatMap(({ command }) => command ? [[JSON.stringify(command), command] as const] : [])).values()]
    if (new Set(commands.map(({ repositoryId }) => repositoryId)).size > 1) refuse(`${criterionId} comes with commands of several repositories, and a proof runs in one: leave the one that shows it best, and name the other in its note.`)
    const [artifact, ...others] = [...new Set(given.flatMap(({ artifact }) => artifact ? [artifact] : []))]
    const kind = (['test', 'evidence', 'note'] as const).find(item => given.some(proof => proof.kind === item))!
    const note = [...new Set([...given.map(proof => proof.note).filter(Boolean), ...(others.length ? [`Also: ${others.join(', ')}`] : [])])].join('; ')
    return { criterionId, kind, ...(commands.length ? { command: commands.length > 1 ? together(commands) : commands[0]! } : {}), ...(artifact ? { artifact } : {}), ...(note ? { note } : {}) }
  })
}

/** The proofs of a call: `proofs`, an entry for each command or file, or one alone in the input itself. */
export function proofsOf(input: Row, repositories: readonly Checkout[], refuse: Refuse): ProofInput[] {
  const { proofs, ...around } = input
  const entries = Array.isArray(proofs) ? proofs : isRow(proofs) ? Object.entries(proofs).map(([criterion, proof]) => isRow(proof) ? { criterion, ...proof } : { criterion, command: proof }) : proofs === undefined ? [input] : refuse('proofs is a list, with an entry for each command, file or note.')
  return onePerCriterion(entries.flatMap(entry => isRow(entry) ? proofOf(entry, around, repositories, refuse) : refuse('Each entry of proofs says which criteria it shows and how.')), refuse)
}

/** The decisions of a call: `decisions`, or one alone in the input itself. */
export function decisionsOf(input: Row, refuse: Refuse): DecisionInput[] {
  const { decisions } = input
  const entries = Array.isArray(decisions) ? decisions : isRow(decisions) ? [decisions] : decisions === undefined ? [input] : refuse('decisions is a list, each with its text and its reason.')
  return entries.map(entry => {
    const given: Row = isRow(entry) ? entry : { text: entry }
    const text = first(given, ['text', 'decision', 'what']), reason = first(given, ['reason', 'why'])
    if (!text || !reason) refuse(!text ? 'A decision needs its text.' : 'A decision needs its reason.')
    const criteria = Array.isArray(given.criteria) ? given.criteria.map(item => String(item)) : str(given.criteria) ? [str(given.criteria)] : undefined, replaces = idsOf(given.replaces)
    return { text, reason, ...(criteria ? { criteria } : {}), ...(given.outsideSpec === true ? { outsideSpec: true } : {}), ...(replaces.length ? { replaces } : {}), ...(given.beforePublishing === true ? { beforePublishing: true } : {}) }
  })
}

const CHANGES = ['added', 'changed', 'retired'] as const
/** The amendments of a call: `amendments`, or one alone in the input itself. One without a reason has the one beside them. */
export function amendmentsOf(input: Row, refuse: Refuse): AmendmentInput[] {
  const { amendments } = input
  const entries = Array.isArray(amendments) && amendments.length ? amendments : isRow(amendments) ? [amendments] : amendments === undefined ? [input] : refuse('amendments is a list, each with what it changes and its reason.')
  return entries.map(entry => {
    const given: Row = isRow(entry) ? entry : {}, change = CHANGES.find(item => item === str(given.change).toLowerCase()) ?? refuse('An amendment says what it does: added, changed or retired.')
    const reason = first(given, ['reason', 'why']) || first(input, ['reason', 'why']) || refuse('An amendment needs its reason.')
    const criterionId = first(given, ['criterion', 'criterionId']), text = str(given.text), shown = str(given.shown), kind = str(given.kind), replaces = idsOf(given.replaces)
    return { change, ...(criterionId ? { criterionId } : {}), ...(text ? { text } : {}), ...(kind === 'judgement' || kind === 'checkable' ? { kind } : {}), ...(shown ? { shown } : {}), reason, ...(replaces.length ? { replaces } : {}) }
  })
}

/** The remarks of the review that stay as they are, each with why: a list, or the reason under each id. */
function leftOf({ left }: Row, refuse: Refuse): Array<{ id: string; reason: string }> {
  const entries = Array.isArray(left) ? left.map(item => isRow(item) ? item : {}) : isRow(left) ? Object.entries(left).map(([id, reason]) => ({ id, reason })) : left === undefined ? [] : refuse('left is a list, each with the id of the remark and why it stays as it is.')
  return entries.map(entry => { const id = first(entry, ['id', 'finding', 'remark']), reason = first(entry, ['reason', 'why']); return id && reason ? { id, reason } : refuse('What you leave says which remark it is (id) and why (reason).') })
}

/** What a delivery is asked with: what is still to be registered, the remarks that stay as they are, and the person's yes when they gave it. */
export function deliveryOf(input: Row, repositories: readonly Checkout[], refuse: Refuse): { proofs?: ProofInput[]; decisions?: DecisionInput[]; left?: Array<{ id: string; reason: string }>; personSaidYes?: true; words?: string } {
  const left = leftOf(input, refuse), proofs = input.proofs === undefined ? [] : proofsOf(input, repositories, refuse), decisions = input.decisions === undefined ? [] : decisionsOf(input, refuse), words = str(input.words)
  return { ...(proofs.length ? { proofs } : {}), ...(decisions.length ? { decisions } : {}), ...(left.length ? { left } : {}), ...(input.confirmed === true ? { personSaidYes: true as const, ...(words ? { words } : {}) } : {}) }
}

// ── What each one answers ───────────────────────────────────────────────────────────────────

const joined = (items: readonly string[]): string => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join('')

export const decided = ({ decisions }: { decisions: Array<{ id: string }> }): unknown =>
  toolResponse({ decisions: decisions.map(item => item.id) }, { summary: `Recorded as ${joined(decisions.map(item => item.id))}.` })

/** `conversationId`: the one that amends. Another one may be building the Spec: whoever passed on what the person asked for is told who takes it up. */
export function amended(id: number, conversationId: string, { amendments, criteria, spec }: { amendments: Array<{ id: string; state: string; criterionId: string }>; criteria: unknown; spec: { state: string; conversationId?: string } }): unknown {
  const ids = joined(amendments.map(item => item.id)), one = amendments.length === 1, data = { amendments: amendments.map(item => ({ id: item.id, state: item.state, criterion: item.criterionId })), criteria }
  if (amendments.some(item => item.state === 'pending')) return toolResponse(data, { summary: `${ids} ${one ? 'waits' : 'wait'} for the person's answer; the criteria stand as they were until then. Go on with what does not depend on ${one ? 'it' : 'them'}.` })
  const next = !spec.conversationId || spec.conversationId === conversationId ? '' : spec.state === 'building' ? ` Spec ${id} is built by itself: it is not delivered without ${one ? 'it' : 'them'}.`
    : spec.state === 'delivered' ? ` Nobody is at Spec ${id} now. Tell the one who built it what changed, with specrails_missions(send) to mission:${spec.conversationId}: it does it and delivers it again.` : ` Nobody builds Spec ${id} now: they start it again from its card.`
  return toolResponse(data, { summary: `${ids} ${one ? 'is applied and written in the Spec with its reason' : 'are applied and written in the Spec with their reasons'}.${next}` })
}

export interface ProvenAnswer { proven: string[]; refused: Array<{ criterionId: string; detail: string; details?: string[] }> }
/** What was not registered, with what its run said. */
export const refusalText = ({ refused }: Pick<ProvenAnswer, 'refused'>): string => refused.map(item => [item.detail, ...(item.details ?? [])].join(' ')).join('\n')
export function proven({ proven: ids, refused }: ProvenAnswer): unknown {
  return toolResponse({ proven: ids, ...(refused.length ? { refused } : {}) },
    { summary: `${joined(ids)} ${ids.length === 1 ? 'has its proof' : 'have their proof'}.${refused.length ? ` Not registered: ${refused.map(item => item.detail).join(' ')}` : ''}` })
}

/** Its full review started, or there is none to start: it goes on either way. */
export function readingAhead({ reading, refused }: { reading?: boolean; refused?: ProvenAnswer['refused'] }): unknown {
  const wrong = refused?.length ? ` These proofs cannot stand, so send them again with deliver: ${refused.map(item => item.detail).join(' ')}` : ''
  return toolResponse({ reading: reading === true, ...(refused?.length ? { refused } : {}) }, { summary: (reading === true
    ? 'An independent reviewer is reading it. Go on: run it, look at it, put right what fails. What they find comes with deliver, and what you change meanwhile is read then.'
    : 'No reading starts now: either nothing is written yet, or the work was reviewed already and what changed since is read when you deliver. Go on.') + wrong })
}

export interface VerifiedAnswer { status: string; deliverable: boolean; reused?: boolean; scoped?: boolean; counts: Record<string, number>; reason?: string }
export function verified(verification: VerifiedAnswer): unknown {
  const { status, counts } = verification
  const tail = status === 'passed' ? (verification.scoped ? 'What you asked for passes; a partial run never certifies the whole.' : verification.reused ? 'Nothing changed since it last passed.' : 'It passes on this content.')
    : status === 'failed' ? `${counts.new} ${counts.new === 1 ? 'failure is' : 'failures are'} new: yours to fix.`
    : status === 'environment' ? 'Something is missing on this machine and Specrails could not install it: yours to put right, within your rules.'
    : verification.reason ?? 'It did not complete.'
  const others = [counts.preexisting ? `${counts.preexisting} already failed before your change` : '', counts.flaky ? `${counts.flaky} passed on a re-run` : ''].filter(Boolean)
  return toolResponse(verification, { summary: `Verification ${status}. ${tail}${others.length ? ` Not yours: ${others.join('; ')}.` : ''}` })
}

export function deliveryAnswered(answer: DeliveryAnswer): unknown {
  const { delivered, ...rest } = answer
  // What is not there, or is the same as nothing, is not sent.
  const data = Object.fromEntries(Object.entries(rest).filter(([key, value]) => key !== 'summary' && key !== 'forPerson' && key !== 'why' && value !== undefined && value !== false && !(Array.isArray(value) && !value.length)))
  return toolResponse({ delivered, ...data }, { summary: deliverySummary(answer) })
}

/** The work outlasts the call: it goes on, and the same call made again waits for it. */
export const stillRunning = (what: string, body: Row): unknown => toolResponse({ running: true, elapsedSeconds: Math.round(Number(body.elapsedMs ?? 0) / 1000), ...(body.lastLine ? { lastLine: body.lastLine } : {}) },
  { summary: `${what} is still running. Call the same action again to get its result; do not change files meanwhile, or the result will not describe them.` })
