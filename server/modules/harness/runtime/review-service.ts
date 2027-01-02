/**
 * The independent review of a Spec's work: an agent of its own, with fresh eyes and
 * read-only, judges the work against the Spec. Specrails measures the change, hands
 * it over, runs the reviewer and writes its findings into the Spec, where a later
 * session takes them up instead of starting again.
 *
 * It can be read beside the verification of that same content (`reviewBeside`): then
 * nothing is written until the verification says that everything passed. The full one can
 * be read before that, while whoever built the work tries it (`reviewAhead`).
 */
import { longPaths } from '../../../util/git-invocation'
import { execFileSync } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { SpecRecordError, activeCriteria, applyReview, nextReview, openFindings, type ReviewFinding, type ReviewRound, type SpecRecord } from '../../specs/domain/spec-record'
import { getAdapter, hasAdapter } from '../../../providers'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { changeSpec, loadSpec, specRules, type SpecChange } from '../../specs/runtime/spec-records'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import type { DriverDescriptor, ProjectionOp } from '../../agent-sessions'
import { isPageDriver, PAGE_DRIVER_SAYS } from '../../browser/runtime/page-driver'
import { parseReview, reviewSystemPrompt, reviewUserPrompt, sameFile, type ReviewMaterial } from '../domain/reviewer'
import { failedBefore, isSpotless, type CheckCommand, type VerificationResult } from '../domain/verification'
import { readOnlyPolicy, runAgentOnce, type AgentRunSpent, type AgentSessionHost } from './agent-run'
import { coreWorkspace, type BuildEnv } from './build-service'
import { changesBetween, effectiveBase, linesChanged, measureChange, snapshotTree } from './change-measure'
import { HarnessFailure } from './harness-failure'
import { settledInPlan } from './plan-settled'
import { checkoutsInUse, readStoredVerification, workExclusions, type SpecWorkspace } from './spec-workspace'
import { SPECRAILS } from '../../specs/domain/spec-history'

const DIFF_FILE_LIMIT = 2 * 1024 * 1024
/** Up to here the change itself goes in the reviewer's first message, with what is around it while that is not much longer; past it, it opens the file. */
const DIFF_IN_MESSAGE = 120_000
const AROUND_IN_MESSAGE = 60_000
/** A changed file that is not longer goes whole: whoever judges the change opens it. */
const SHORT_FILE = 12_000
/** What goes with the lines that changed: the whole of each function they are in, and of the files that are short. */
type Around = 'functions' | 'files'

export interface ReviewerChoice { driver: string; model: string; effort?: string }
export interface ReviewDeps {
  host: AgentSessionHost
  /** The session host scope of the project. */
  scope: string
  reviewer: ReviewerChoice
  onOps?: (ops: ProjectionOp[]) => void
  /** Injectable for tests: the diff of a checkout against a commit, as text. `paths`: only of these. */
  diff?: (repoPath: string, baseSha: string, tree: string, around?: Around, paths?: readonly string[]) => string
}
interface ReviewOutcome { change: SpecChange; round: ReviewRound; /** New findings of a check round that were left out: not about what changed. */ dropped: number; usage?: unknown }

/**
 * `bases`: the commit each repository's work was measured from (see effectiveBase); a round without them used the checkout's
 * start. `criteria`: what the Spec asked for as its reviewer read it; a round without them is from before they were kept.
 * `untold`: it was read while the work was still being tried, and whoever built it has not been told what it left.
 */
interface RoundFile { round: number; trees: Record<string, string>; bases?: Record<string, string>; criteria?: Record<string, string>; untold?: true }
const roundsDir = (env: BuildEnv, id: number): string => path.join(specRecordDir(env.projectHome, id), 'reviews')
function readRound(env: BuildEnv, id: number, round: number): RoundFile | undefined {
  try { return JSON.parse(fs.readFileSync(path.join(roundsDir(env, id), String(round), 'round.json'), 'utf8')) as RoundFile } catch { return undefined }
}
/**
 * Whether the work is now measured from another base than the last review read it from: the branch took
 * its base branch in since (to clear a conflict). That review read other work, whatever the content.
 */
export function baseMovedSinceReview(env: BuildEnv, id: number, reviews: number = loadSpec(env, id).record.reviews.length): boolean {
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace || reviews === 0) return false
  const last = readRound(env, id, reviews)
  if (!last) return false
  return workspace.repositories.some(repository => (last.bases?.[repository.id] ?? repository.baseSha) !== effectiveBase(repository))
}

/** A criterion that nothing showed yet was not judged, whatever was said of the rest. */
const asRead = (record: SpecRecord): Record<string, string> => Object.fromEntries(activeCriteria(record).filter(criterion => record.proofs.some(proof => proof.criterionId === criterion.id)).map(criterion => [criterion.id, criterion.text]))
/** The criteria that the last review did not read as they are now, added, changed or shown for the first time since: it says nothing of them, whatever the content. */
export function criteriaSinceReview(env: BuildEnv, id: number, record: SpecRecord): string[] {
  const read = readRound(env, id, record.reviews.length)?.criteria
  return read ? activeCriteria(record).filter(criterion => read[criterion.id] !== criterion.text).map(criterion => criterion.id) : []
}

/** Whether the last review read the content these trees are of, whatever it was called then. */
export const hasReadLast = (env: BuildEnv, id: number, record: Pick<SpecRecord, 'reviews'>, trees: Record<string, string>): boolean => { const read = readRound(env, id, record.reviews.length)?.trees; return !!read && Object.entries(trees).every(([repository, tree]) => read[repository] === tree) }

function defaultDiff(repoPath: string, baseSha: string, tree: string, around?: Around, paths: readonly string[] = []): string {
  const git = (...args: string[]): string => execFileSync('git', [...longPaths(), '-c', 'core.quotepath=false', ...args], { cwd: repoPath, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  const diff = (given: readonly string[], of: readonly string[]): string => git('diff', '--no-color', ...given, baseSha, tree, '--', ...of)
  if (around !== 'files') return diff(around ? ['--function-context'] : [], paths)
  // One that is new is whole in its diff already.
  const changed = git('diff', '--name-only', '-z', '--diff-filter=M', baseSha, tree, '--', ...paths).split('\0').filter(Boolean)
  const sizes = new Map(changed.length ? git('ls-tree', '-l', '-z', tree, '--', ...changed).split('\0').filter(Boolean).map(line => { const [facts, file] = line.split('\t'); return [file!, Number(facts!.split(/ +/)[3])] }) : [])
  const short = changed.filter(file => sizes.get(file)! <= SHORT_FILE)
  return (short.length ? diff(['--unified=1000000'], short.map(file => `:(literal)${file}`)) : '') + diff(['--function-context'], [...paths, ...short.map(file => `:(exclude,literal)${file}`)])
}

/** A review ready to be read: the work as it is now, measured, and what the reviewer is given. */
interface PreparedReview {
  kind: 'full' | 'check'
  round: number
  directory: string
  cwd: string
  /** The content of each checkout, and the commit it was measured from. */
  trees: Record<string, string>
  bases: Record<string, string>
  material: ReviewMaterial
}

/** `beside`: the commands that run on this same content while it is read; `record` then carries the proofs among them. `isAhead`: they will run, before the work goes out. */
function prepareReview(env: BuildEnv, id: number, workspace: SpecWorkspace, deps: ReviewDeps, options: { full?: boolean; record?: SpecRecord; beside?: CheckCommand[]; isAhead?: boolean } = {}): PreparedReview {
  const record = options.record ?? loadSpec(env, id).record
  const planned = options.full ? 'full' : nextReview(record)
  const next = planned === 'exhausted' && baseMovedSinceReview(env, id, record.reviews.length) ? 'check' : planned
  if (next === 'exhausted') throw new SpecRecordError('invalid-state', 'The reviews of this Spec are used up: one full and two checks. Only the person can ask for a new full review.')
  const round = record.reviews.length + 1
  const directory = path.join(roundsDir(env, id), String(round))
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const previous = next === 'check' ? readRound(env, id, record.reviews.length) : undefined
  const trees: Record<string, string> = {}
  const bases: Record<string, string> = {}
  const changedSince: string[] = []
  const repositories: ReviewMaterial['repositories'] = []
  const touchedTests: string[] = [], pageDrivers: string[] = []
  const diff = deps.diff ?? defaultDiff, changedCriteria = next === 'check' ? criteriaSinceReview(env, id, record) : []
  /** What each diff of the message goes from, and what it is of. */
  const shown: Array<{ from: string; paths: readonly string[] }> = []
  // A check is about what changed since the last review, unless what that one read was other work, or did not say what this one has to judge.
  const isAboutWhatChanged = !changedCriteria.length && !baseMovedSinceReview(env, id, record.reviews.length)
  for (const repository of workspace.repositories) {
    const base = effectiveBase(repository)
    bases[repository.id] = base
    const measured = measureChange(repository.path, base, workExclusions(repository))
    trees[repository.id] = measured.tree
    const prefix = workspace.repositories.length > 1 ? `${repository.id}/` : ''
    touchedTests.push(...measured.touchedTests.map(file => prefix + file))
    const earlier = previous?.trees[repository.id]
    const nameOf = (file: string): string => file.replace(/ \((added|deleted)\)$/, ''), own = measured.files.map(nameOf)
    // Hundreds of lines that this same app gave: reading them says nothing of the work.
    const given = own.filter(file => isPageDriver(repository.path, file)), paths = given.map(file => `:(exclude,literal)${file}`)
    pageDrivers.push(...given.map(file => prefix + file))
    // What the branch took in from its base since the work started is not what the work changed since the last round.
    const fromBase = base === repository.baseSha ? new Set<string>() : new Set(changesBetween(repository.path, repository.baseSha, base).map(file => file.path))
    const since = next !== 'check' ? [] : earlier ? changesBetween(repository.path, earlier, measured.tree).map(file => file.path).filter(file => own.includes(file) || !fromBase.has(file)) : own
    changedSince.push(...since.map(file => prefix + file))
    const isSince = !!earlier && isAboutWhatChanged && since.length > 0
    shown.push(isSince ? { from: earlier, paths: fromBase.size ? since.map(file => `:(literal)${file}`) : paths } : { from: base, paths })
    const text = diff(repository.path, base, measured.tree, undefined, paths)
    const diffFile = path.join(directory, `${repository.id}.diff`)
    fs.writeFileSync(diffFile, text.length > DIFF_FILE_LIMIT ? text.slice(0, DIFF_FILE_LIMIT) + '\n[The diff is longer than this file shows: read the changed files in the checkout for the rest.]\n' : text, { mode: 0o600 })
    repositories.push({ id: repository.id, name: repository.name, path: repository.path, baseSha: base, changedFiles: measured.files.map(file => given.includes(nameOf(file)) ? `${file}: as Specrails gives it, not in the diff` : file), ...(measured.truncated ? { truncated: true } : {}), diffFile,
      diff: isSince ? diff(repository.path, earlier, measured.tree, undefined, shown.at(-1)!.paths) : text, ...(isSince ? { isSince } : {}) })
  }
  const last = options.beside ? undefined : readStoredVerification(env.projectHome, id).last
  const material: ReviewMaterial = { record, rules: specRules(env, record).rules, kind: next, repositories, touchedTests, ...(pageDrivers.length ? { pageDriver: { files: pageDrivers, says: PAGE_DRIVER_SAYS } } : {}), plan: settledInPlan(env, id), files: env.filesOf?.(record) ?? [], ...(last ? { verification: last } : {}), ...(options.beside ? { running: options.beside } : {}), ...(options.isAhead ? { isAhead: true as const } : {}),
    ...(next === 'check' ? { openFindings: openFindings(record), changedSinceLastReview: [...new Set(changedSince)], changedCriteria } : {}) }
  // The change goes in the message itself while it fits there: opening a file for it takes the reviewer a call or more.
  const size = (texts: string[]): number => texts.reduce((total, text) => total + text.length, 0), plain = repositories.map(repository => repository.diff!)
  const most = hasAdapter(deps.reviewer.driver) ? getAdapter(deps.reviewer.driver).capabilities.messageBytes : undefined
  const isInMessage = (['files', 'functions', undefined] as const).some(around => {
    if (size(plain) > (around ? AROUND_IN_MESSAGE : DIFF_IN_MESSAGE)) return false
    const texts = around ? repositories.map((repository, index) => diff(repository.path, shown[index]!.from, trees[repository.id]!, around, shown[index]!.paths)) : plain
    if (around && size(texts) > AROUND_IN_MESSAGE) return false
    repositories.forEach((repository, index) => { repository.diff = texts[index]!; repository.isWhole = around === 'files' })
    return !most || Buffer.byteLength(JSON.stringify(`${reviewSystemPrompt(next)}\n\n${reviewUserPrompt(material)}`)) <= most
  })
  if (!isInMessage) for (const repository of repositories) delete repository.diff
  return { kind: next, round, directory, cwd: workspace.repositories[0]!.path, trees, bases, material }
}

interface ReviewAnswer { parsed: NonNullable<ReturnType<typeof parseReview>>; usage?: unknown }
/** Runs the reviewer on what is prepared, twice at most. Writes nothing in the Spec. */
async function readReview(env: BuildEnv, id: number, deps: ReviewDeps, { kind, round, cwd, material }: PreparedReview, signal?: AbortSignal): Promise<ReviewAnswer> {
  const { record } = material
  const client = await deps.host.acquire(deps.scope).catch(error => { const said = `The agent session host is not available: ${error instanceof Error ? error.message : String(error)}`; throw new HarnessFailure(said, error, { of: deps.reviewer.driver, why: 'engine', said }) })
  const driver = (client.initialize?.drivers ?? []).find((item: DriverDescriptor) => item.id === deps.reviewer.driver)
  let failure: unknown
  for (let attempt = 1; attempt <= 2; attempt++) {
    const startedAt = new Date()
    const spent = ({ usage, context }: AgentRunSpent, ok: boolean): void => {
      try {
        env.noteModelCall?.({ kind: 'reviewer', specId: id, ...(record.conversationId ? { conversationId: record.conversationId } : {}), provider: deps.reviewer.driver, model: usage.model ?? deps.reviewer.model, startedAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(),
          tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, tokensCacheRead: usage.cacheReadTokens, tokensCacheCreate: usage.cacheWriteTokens, context, costUsd: usage.costUsd, costEstimated: usage.costEstimated, ok })
      } catch { /* the accounts never stop a review */ }
    }
    try {
      // A name of its own each time: Core never opens one again, and a round whose review failed or was cut is reviewed again.
      const answer = await runAgentOnce(deps.host, { scope: deps.scope, sessionId: `review:${id}:${round}:${randomUUID()}`, driver: deps.reviewer.driver, model: deps.reviewer.model, ...(deps.reviewer.effort ? { effort: deps.reviewer.effort } : {}),
        cwd, systemPrompt: reviewSystemPrompt(kind), prompt: reviewUserPrompt(material), policy: readOnlyPolicy(driver), metadata: { surface: 'review', specId: id, round },
        ...(deps.onOps ? { onOps: deps.onOps } : {}), ...(signal ? { signal } : {}), onUnanswered: cut => spent(cut, false) })
      const parsed = parseReview(answer.text, material)
      spent(answer, parsed !== undefined)
      if (!parsed) { failure = new Error('The reviewer did not answer in the form it was asked for.'); continue }
      return { parsed, usage: answer.usage }
    } catch (error) {
      // Cut from outside: not a reviewer to try again.
      if (signal?.aborted) throw signal.reason
      failure = error
    }
  }
  throw failure instanceof HarnessFailure ? failure : new HarnessFailure(`The review could not be done: ${failure instanceof Error ? failure.message : String(failure)}`, failure)
}

/** Writes in the Spec what the reviewer said of `candidateHash`: the round is used, and its findings are open. */
function writeReview(env: BuildEnv, id: number, deps: ReviewDeps, { kind, round, directory, trees, bases, material }: PreparedReview, { parsed, usage }: ReviewAnswer, candidateHash: string, untold?: true): ReviewOutcome {
  const change = changeSpec<ReviewRound>(SPECRAILS, env, id, (current, at) => { const applied = applyReview(current, { kind, candidateHash, summary: parsed.summary, findings: parsed.findings, closed: parsed.closed, reviewer: `${deps.reviewer.driver}/${deps.reviewer.model}` }, at); return { record: applied.record, value: applied.round } })
  fs.writeFileSync(path.join(directory, 'round.json'), JSON.stringify({ round, trees, bases, criteria: asRead(material.record), ...(untold ? { untold } : {}) } satisfies RoundFile, null, 2) + '\n', { mode: 0o600 })
  env.ownership?.publish()
  return { change, round: change.value!, dropped: parsed.dropped, usage }
}

/**
 * Runs the review that comes next: the full one first, then at most two that only
 * check. Refused when no review is left; the person can ask for a new full one
 * (`full: true`). When the branch took its base in since the last round, that round
 * read other work: one more check reads this one, used up or not.
 */
export async function reviewSpec(env: BuildEnv, id: number, deps: ReviewDeps, options: { full?: boolean; signal?: AbortSignal } = {}): Promise<ReviewOutcome> {
  refuseElsewhere(env.ownership, { spec: id })
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace) throw new SpecRecordError('not-building', 'This Spec is not being built yet: it has no checkout.')
  const prepared = prepareReview(env, id, workspace, deps, options)
  const candidateHash = await env.verification.identify(coreWorkspace(env, id, workspace, prepared.directory))
  return writeReview(env, id, deps, prepared, await readReview(env, id, deps, prepared, options.signal), candidateHash)
}

/** The content of the checkouts now, a tree for each. */
const treesNow = (env: BuildEnv, id: number, workspace: SpecWorkspace): Record<string, string> => Object.fromEntries((checkoutsInUse(env.projectHome, id) ?? workspace).repositories.map(repository => [repository.id, snapshotTree(repository.path, workExclusions(repository))]))
const isSameWork = (read: Record<string, string>, now: Record<string, string>): boolean => Object.entries(read).every(([repository, tree]) => now[repository] === tree)

/**
 * Reads the whole work as it is now, while whoever built it goes on: runs it, looks at it, puts right what fails. `candidate` is the
 * Spec with the proofs it came with and `running` what the delivery will run. Its round is written when it ends, and the delivery tells
 * what it left (`leftByReadAhead`); what changed since is read by the check that follows. Nothing is started when the full review is
 * not the one that comes next, or when nothing was written yet.
 */
export function reviewAhead(env: BuildEnv, id: number, deps: ReviewDeps, candidate: SpecRecord, running: CheckCommand[], signal?: AbortSignal): Promise<ReviewOutcome> | undefined {
  refuseElsewhere(env.ownership, { spec: id })
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace || nextReview(candidate) !== 'full' || !workspace.repositories.some(repository => measureChange(repository.path, effectiveBase(repository), workExclusions(repository)).files.length)) return undefined
  const prepared = prepareReview(env, id, workspace, deps, { record: candidate, beside: running, isAhead: true })
  // Work that moved before it had its name is not the work that was read: then it goes by its trees, which name nothing else.
  const named = env.verification.identify(coreWorkspace(env, id, workspace, prepared.directory)).then(name => isSameWork(prepared.trees, treesNow(env, id, workspace)) ? name : undefined).catch(() => undefined)
  return readReview(env, id, deps, prepared, signal).then(async answer => writeReview(env, id, deps, prepared, answer, await named ?? Object.values(prepared.trees).join('+'), true))
}

/** How near to where a finding is a change has to be to have put it right, in lines. */
const NEAR = 10
/**
 * What the review that was read ahead left to put right, and nobody has told whoever built the work. Only what is surely still so: a
 * finding about something that changed since, there or near, may be put right already, and the check that follows says it.
 */
export function leftByReadAhead(env: BuildEnv, id: number, record: SpecRecord): ReviewFinding[] {
  const round = record.reviews.length, read = round ? readRound(env, id, round) : undefined, workspace = read?.untold && checkoutsInUse(env.projectHome, id)
  if (!read || !workspace) return []
  const now = treesNow(env, id, workspace), changed = workspace.repositories.flatMap(({ id: repository, path: checkout }) => { const from = read.trees[repository], to = now[repository]; return from && to ? changesBetween(checkout, from, to).map(({ path: file, status }) => ({ file, near: (line: number) => status !== 'modified' || linesChanged(checkout, from, to, file).some(([first, last]) => line >= first - NEAR && line <= last + NEAR) })) : [] })
  return openFindings(record).filter(({ openedIn, blocking, quick, left, file, line }) => openedIn === round && (blocking || quick) && !left && (file ? !changed.some(item => sameFile(item.file, file) && (!line || item.near(line))) : isSameWork(read.trees, now)))
}
/** The last review was read ahead, and whoever built the work was told nothing of it: all that it left was about what changed since. */
export const isUntold = (env: BuildEnv, id: number, record: Pick<SpecRecord, 'reviews'>): boolean => !!readRound(env, id, record.reviews.length)?.untold
/** They were told. */
export function readAheadTold(env: BuildEnv, id: number, record: SpecRecord): void {
  const { untold, ...read } = readRound(env, id, record.reviews.length) ?? { round: 0, trees: {} }
  if (untold) fs.writeFileSync(path.join(roundsDir(env, id), String(read.round), 'round.json'), JSON.stringify(read, null, 2) + '\n', { mode: 0o600 })
}

/** The review that comes next, being read while its content is verified. */
export interface ReviewBeside {
  /**
   * The verification ended: the review counts when it passed with nothing the reviewer had to know and the content is still the one it read.
   * Nothing otherwise: it is made again, with the results in front. `whenRead`: before the content is looked at again.
   */
  settle(verification: VerificationResult, whenRead?: () => void): Promise<ReviewOutcome | undefined>
  /** Cuts it, if it is still being read. What it said is written nowhere, and no round is used. */
  drop(): void
}
/**
 * Starts the review that comes next beside the verification of the content as it is now. `candidate` is the
 * Spec with the proofs that are being run, `running` what is run. Nothing is started when something says that
 * it would not count: the last verification of this Spec was not clean, or the unchanged code already fails;
 * nor when no review is due, or the last one read this same content.
 */
export function reviewBeside(env: BuildEnv, id: number, deps: ReviewDeps, candidate: SpecRecord, running: CheckCommand[], signal?: AbortSignal): ReviewBeside | undefined {
  const workspace = checkoutsInUse(env.projectHome, id), stored = readStoredVerification(env.projectHome, id), rounds = candidate.reviews.length
  if (!workspace || (stored.last && !isSpotless(stored.last)) || failedBefore(stored.baseline)) return undefined
  const moved = baseMovedSinceReview(env, id, rounds)
  if (nextReview(candidate) === 'exhausted' && !moved) return undefined
  const prepared = prepareReview(env, id, workspace, deps, { record: candidate, beside: running }), last = rounds ? readRound(env, id, rounds) : undefined
  if (last && !moved && isSameWork(prepared.trees, last.trees) && !criteriaSinceReview(env, id, candidate).length) return undefined
  const cut = new AbortController(), stop = (): void => cut.abort(signal!.reason)
  if (signal?.aborted) return undefined
  signal?.addEventListener('abort', stop, { once: true })
  const reading = readReview(env, id, deps, prepared, cut.signal).finally(() => signal?.removeEventListener('abort', stop))
  // Whoever waits for it hears how it fails; a review that is thrown away fails for nobody.
  reading.catch(() => undefined)
  const drop = (): void => cut.abort(new Error('This review is not needed any more.'))
  return {
    async settle(verification, whenRead) {
      if (!isSpotless(verification)) { drop(); return undefined }
      const answer = await reading
      whenRead?.()
      return isSameWork(prepared.trees, treesNow(env, id, workspace)) ? writeReview(env, id, deps, prepared, answer, verification.candidateHash) : undefined
    },
    drop,
  }
}
