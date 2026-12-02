/**
 * Canonical open-source-style PR body for the safe-pr-review-flow's draft PRs,
 * composed at CREATE-PR time (rail-pr-decision has db + git + ticket store).
 *
 * Shape:
 *   <one-paragraph summary: loop name, N tickets, base branch>
 *   ## <ref> — <title>          (ref = Jira key when linked, else #<local id>)
 *     **Problem**   — the spec's leading narrative (omitted when missing)
 *     **Solution**  — a tight digest of the designed approach; overflow lands
 *                     in a collapsed <details> block, never a full spec dump
 *     **Tests**     — HONEST: derived from the branch diff (touched test
 *                     files); "No test files changed in this diff." when none;
 *                     an explicit unavailable note when the diff failed
 *   ## Changes                   (per-branch diffstat; omitted when git failed)
 *
 * The diff collection (`collectBranchChanges`) is graceful-by-contract: a git
 * failure marks the branch `failed` and can only degrade the body — it NEVER
 * blocks PR creation. The body builder itself is pure/sync.
 */
import type { GitRunner } from '../../../worktree-manager'
import { splitDescriptionAtContractLayer } from '../../conversations/runtime/explore-contract-refine'
import { ticketRef, type TicketNamingInput } from './pr-naming'
import { isTestFilePath } from '../../../util/test-file-path'

export interface PrBodyTicket extends TicketNamingInput {
  description?: string | null
  /** The unit branch carrying this ticket's work (keys into the changes map). */
  branch?: string | null
  /** The delivered OpenSpec proposal's `## What Changes`, when the run left one. */
  whatChanged?: string | null
}

export interface BranchChanges {
  branch: string
  filesChanged: number
  insertions: number
  deletions: number
  /** Touched test files (server/client conventions: *.test.* / *.spec.* / __tests__/). */
  testFiles: string[]
  /** True when the diff could not be computed for this branch. */
  failed: boolean
}

const PROBLEM_MAX = 600
const SOLUTION_MAX = 900
const OVERFLOW_MAX = 3000
const MAX_TEST_FILES_LISTED = 20

export { isTestFilePath }

/**
 * Per-branch diffstat + touched test files via `git diff` against the base
 * (three-dot: what the branch adds over the merge-base). Failures are recorded
 * per branch (`failed: true`) — never thrown.
 */
export async function collectBranchChanges(
  git: GitRunner,
  repoDir: string,
  baseBranch: string,
  branches: string[],
): Promise<Map<string, BranchChanges>> {
  const out = new Map<string, BranchChanges>()
  for (const branch of [...new Set(branches)]) {
    const entry: BranchChanges = { branch, filesChanged: 0, insertions: 0, deletions: 0, testFiles: [], failed: false }
    try {
      const stat = await git.run(['diff', '--shortstat', `${baseBranch}...${branch}`], repoDir)
      const names = await git.run(['diff', '--name-status', `${baseBranch}...${branch}`], repoDir)
      if (stat.code !== 0 || names.code !== 0) {
        entry.failed = true
      } else {
        const parsed = parseShortstat(stat.stdout)
        entry.filesChanged = parsed.filesChanged
        entry.insertions = parsed.insertions
        entry.deletions = parsed.deletions
        entry.testFiles = parseNameStatus(names.stdout).filter(isTestFilePath)
      }
    } catch {
      entry.failed = true
    }
    out.set(branch, entry)
  }
  return out
}

/** Parse `N files changed, X insertions(+), Y deletions(-)` (any part may be absent). */
export function parseShortstat(stdout: string): { filesChanged: number; insertions: number; deletions: number } {
  const files = /(\d+) files? changed/.exec(stdout)
  const ins = /(\d+) insertions?\(\+\)/.exec(stdout)
  const del = /(\d+) deletions?\(-\)/.exec(stdout)
  return {
    filesChanged: files ? parseInt(files[1], 10) : 0,
    insertions: ins ? parseInt(ins[1], 10) : 0,
    deletions: del ? parseInt(del[1], 10) : 0,
  }
}

/** Parse `git diff --name-status` output into touched paths (rename → new path). */
export function parseNameStatus(stdout: string): string[] {
  const paths: string[] = []
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split('\t')
    if (parts.length < 2) continue
    paths.push(parts[parts.length - 1])
  }
  return paths
}

export interface CanonicalPrBodyInput {
  loopName: string
  baseBranch: string
  tickets: PrBodyTicket[]
  /** Keyed by branch; null/undefined ⇒ the whole diff pass failed → section omitted. */
  changes?: Map<string, BranchChanges> | null
  /** Total AI spend of the runs behind this PR. null/undefined ⇒ footer omitted
   *  (legacy runs with no priced invocations, or the lookup failed — cost must
   *  never block or degrade PR creation). */
  costUsd?: { totalUsd: number; estimated: boolean } | null
  /** The reviewer's risk brief (Core `reviewBrief: 1`). null/undefined/empty ⇒
   *  no block, so PRs from older Cores read exactly as before. */
  reviewBrief?: PrBodyReviewBrief | null
  /** Intent -> Spec only: Core's derivation coverage (one short line). */
  derivation?: { change: string | null; files: number; explained: number; unexplainedFiles: string[]; unexplainedOmitted: number } | null
  /** One solution across several repositories: this PR's place in it. */
  related?: PrBodyRelated | null
  /** Delivered without local verification (the person left it to CI): said up front. */
  unverified?: boolean
}

/** The other repositories of the same solution, and the merge order. */
export interface PrBodyRelated {
  /** This PR's repository. */
  repository: string
  /** Repositories whose pull requests must merge before this one. */
  dependsOn: string[]
  /** Every repository of the solution (this one included), with its PR when it exists. */
  repositories: Array<{ name: string; prUrl: string | null; dependsOn: string[] }>
}

/** `### Part of a multi-repository change` — siblings, PR links and the merge order. */
export function buildRelatedBlock(related: PrBodyRelated | null | undefined): string | null {
  if (!related || related.repositories.length < 2) return null
  const lines = ['### Part of a multi-repository change']
  if (related.dependsOn.length) lines.push(`**Merge after:** ${related.dependsOn.map(codeSpan).join(', ')} — this change depends on them being merged (and deployed) first.`)
  for (const repository of related.repositories) {
    const here = repository.name === related.repository ? ' (this PR)' : ''
    const link = repository.prUrl ? ` — ${repository.prUrl}` : ' — PR not opened yet'
    const after = repository.dependsOn.length ? ` · after ${repository.dependsOn.map(codeSpan).join(', ')}` : ''
    lines.push(`- ${codeSpan(repository.name)}${here}${link}${after}`)
  }
  return lines.join('\n')
}

/** The slice of the reviewer brief a PR body carries: what a human must look at. */
export interface PrBodyReviewBrief {
  risks: Array<{ severity: 'high' | 'medium' | 'low'; area: string | null; whatToLookAt: string; ref: string | null }>
  untested: Array<{ path: string; why: string | null }>
  humanChecks: string[]
}

const BRIEF_LIST_MAX = 10
const SEVERITY_LABEL = { high: 'High', medium: 'Medium', low: 'Low' } as const

/**
 * Short "What to look at" block under the summary: high and medium risks,
 * untested paths and human checks. Low risks, behaviour changes and invariants
 * stay in the review packet. Returns null when there is nothing to list.
 */
export function buildReviewBriefBlock(brief: PrBodyReviewBrief | null | undefined): string | null {
  if (!brief) return null
  const risks = brief.risks.filter((risk) => risk.severity === 'high' || risk.severity === 'medium').slice(0, BRIEF_LIST_MAX)
  const untested = brief.untested.slice(0, BRIEF_LIST_MAX)
  const checks = brief.humanChecks.map(cleanInline).filter(Boolean).slice(0, BRIEF_LIST_MAX)
  if (risks.length === 0 && untested.length === 0 && checks.length === 0) return null
  const chunks = ['## What to look at', '_Advisory brief from the AI reviewer: where a human should look first. It is not a verification result._']
  if (risks.length > 0) {
    chunks.push('**Risks**', risks.map((risk) => {
      const area = risk.area ? ` · ${cleanInline(risk.area)}` : ''
      const ref = risk.ref ? ` (${codeSpan(risk.ref)})` : ''
      return `- **${SEVERITY_LABEL[risk.severity]}**${area} — ${cleanInline(risk.whatToLookAt)}${ref}`
    }).join('\n'))
  }
  if (untested.length > 0) {
    chunks.push('**Untested paths**', untested.map((entry) => `- ${codeSpan(entry.path)}${entry.why ? ` — ${cleanInline(entry.why)}` : ''}`).join('\n'))
  }
  if (checks.length > 0) {
    chunks.push('**Human checks**', checks.map((check) => `- [ ] ${check}`).join('\n'))
  }
  return chunks.join('\n\n')
}

function codeSpan(raw: string): string {
  return `\`${cleanInline(raw).replace(/`/g, "'")}\``
}

/** `> Derived from an Intent session: change X, N/M changed files explained (K unexplained).` */
export function buildDerivationLine(derivation: CanonicalPrBodyInput['derivation']): string | null {
  if (!derivation) return null
  const unexplained = derivation.unexplainedFiles.length + derivation.unexplainedOmitted
  const change = derivation.change ? ` OpenSpec change \`${derivation.change}\`,` : ''
  return `> Derived from an Intent session:${change} ${derivation.explained}/${derivation.files} changed files explained by its design${unexplained > 0 ? ` (${unexplained} unexplained — see the review packet)` : ''}.`
}

export function buildCanonicalPrBody(input: CanonicalPrBodyInput): string {
  const parts: string[] = [summaryParagraph(input)]
  if (input.unverified) parts.push('> **Not verified locally.** A check could not run on the machine that built this change, and verification was left to CI: review the CI results of this pull request before merging.')

  const relatedBlock = buildRelatedBlock(input.related)
  if (relatedBlock) parts.push(relatedBlock)

  const briefBlock = buildReviewBriefBlock(input.reviewBrief)
  if (briefBlock) parts.push(briefBlock)

  for (const t of input.tickets) {
    parts.push(ticketSection(t, input.changes ?? null))
  }

  const derivationLine = buildDerivationLine(input.derivation ?? null)
  if (derivationLine) parts.push(derivationLine)

  const changesSection = buildChangesSection(input.changes ?? null)
  if (changesSection) parts.push(changesSection)

  const costLine = buildCostFooter(input.costUsd ?? null)
  if (costLine) parts.push(costLine)

  return parts.join('\n\n')
}

/** `> Specrails cost: $X.XX` — the transparency footer that keeps AI spend
 *  visible at the exact place the work is reviewed. `~` marks a total that
 *  includes rate-card estimates (providers without native cost, kill-path
 *  reconstructions). */
function buildCostFooter(cost: { totalUsd: number; estimated: boolean } | null): string | null {
  if (!cost || !Number.isFinite(cost.totalUsd) || cost.totalUsd <= 0) return null
  const prefix = cost.estimated ? '~' : ''
  return `> Specrails cost: ${prefix}$${cost.totalUsd.toFixed(2)}`
}

function summaryParagraph(input: CanonicalPrBodyInput): string {
  const n = input.tickets.length
  const refs = input.tickets.map((t) => displayRef(t)).join(', ')
  const noun = n === 1 ? 'ticket' : 'tickets'
  return (
    `This pull request delivers ${n} ${noun} (${refs}) implemented by the ` +
    `**${input.loopName}** run against \`${input.baseBranch}\`. Each ticket below ` +
    `describes the problem it addresses, the approach taken, and the test files ` +
    `touched by its diff.`
  )
}

/** Body-facing ref: Jira key verbatim when linked, `#<id>` for local tickets. */
function displayRef(t: PrBodyTicket): string {
  return t.jiraKey?.trim() ? ticketRef(t) : `#${t.ticketId}`
}

function ticketSection(t: PrBodyTicket, changes: Map<string, BranchChanges> | null): string {
  const title = cleanInline(t.title)
  const heading = title ? `## ${displayRef(t)} — ${title}` : `## ${displayRef(t)}`
  const chunks: string[] = [heading]

  const narrative = extractSpecNarrative(t.description)
  if (narrative.problem) {
    chunks.push('**Problem**', clampText(narrative.problem, PROBLEM_MAX))
  }
  const delivered = t.whatChanged?.trim()
  if (delivered) chunks.push('**What changed**', clampText(delivered, SOLUTION_MAX))
  if (narrative.solution) {
    chunks.push('**Solution**', clampText(narrative.solution, SOLUTION_MAX))
    if (narrative.overflow) {
      chunks.push(
        `<details>\n<summary>Full spec digest</summary>\n\n${clampText(narrative.overflow, OVERFLOW_MAX)}\n\n</details>`,
      )
    }
  }

  chunks.push('**Tests**', testsLine(t, changes))
  return chunks.join('\n\n')
}

function testsLine(t: PrBodyTicket, changes: Map<string, BranchChanges> | null): string {
  const entry = t.branch ? changes?.get(t.branch) : undefined
  if (!entry || entry.failed) {
    return '_Diff unavailable — test changes could not be derived._'
  }
  if (entry.testFiles.length === 0) {
    return 'No test files changed in this diff.'
  }
  const listed = entry.testFiles.slice(0, MAX_TEST_FILES_LISTED)
  const lines = listed.map((f) => `- \`${f}\``)
  const more = entry.testFiles.length - listed.length
  if (more > 0) lines.push(`- … and ${more} more`)
  return lines.join('\n')
}

function buildChangesSection(changes: Map<string, BranchChanges> | null): string | null {
  if (!changes) return null
  const ok = [...changes.values()].filter((c) => !c.failed)
  if (ok.length === 0) return null
  const lines = ok.map((c) => {
    const stat =
      c.filesChanged > 0
        ? `${c.filesChanged} file${c.filesChanged === 1 ? '' : 's'} changed, +${c.insertions} −${c.deletions}`
        : 'no file changes detected'
    return `- \`${c.branch}\` — ${stat}`
  })
  return ['## Changes', lines.join('\n')].join('\n\n')
}

// ─── Spec narrative extraction ────────────────────────────────────────────────

interface SpecNarrative {
  problem: string | null
  solution: string | null
  /** Solution content beyond the visible digest (rendered inside <details>). */
  overflow: string | null
}

const PROBLEM_HEADING_RE = /\b(problem|context|background|motivation|why)\b/i
const SOLUTION_HEADING_RE = /\b(solution|approach|design|implementation|proposal|how|what)\b/i

interface Section {
  /** null = the preamble before any heading. */
  title: string | null
  content: string
}

/**
 * Split a spec description into Problem/Solution digests:
 *  - a heading matching problem/context/background wins the Problem slot,
 *    else the leading narrative before the first heading;
 *  - headings matching solution/approach/design/implementation feed the
 *    Solution slot, else everything that is not the Problem;
 *  - the Contract Layer appendix (app machinery) is stripped first.
 * Tolerates missing/empty descriptions (both slots null → headings omitted).
 */
export function extractSpecNarrative(description: string | null | undefined): SpecNarrative {
  if (typeof description !== 'string' || !description.trim()) {
    return { problem: null, solution: null, overflow: null }
  }
  const { user } = splitDescriptionAtContractLayer(description)
  const text = user.replace(/\r\n/g, '\n').trim()
  if (!text) return { problem: null, solution: null, overflow: null }

  const sections = splitSections(text)
  const preamble = sections.find((s) => s.title === null)?.content?.trim() ?? ''
  const headed = sections.filter((s): s is Section & { title: string } => s.title !== null)

  let problem: string | null = null
  const problemSection = headed.find((s) => PROBLEM_HEADING_RE.test(s.title))
  if (problemSection?.content.trim()) {
    problem = problemSection.content.trim()
  } else if (preamble) {
    problem = preamble
  }

  const solutionParts: string[] = []
  const solutionSections = headed.filter((s) => s !== problemSection && SOLUTION_HEADING_RE.test(s.title))
  if (solutionSections.length > 0) {
    for (const s of solutionSections) {
      if (s.content.trim()) solutionParts.push(sectionDigest(s))
    }
  } else {
    // No explicit solution headings: use the remaining content (everything
    // after what we used as the problem).
    const rest = headed.filter((s) => s !== problemSection && s.content.trim())
    if (rest.length > 0) {
      for (const s of rest) solutionParts.push(sectionDigest(s))
    } else if (!problemSection && preamble && problem === preamble) {
      // Heading-less description: first paragraph = problem, remainder = solution.
      const paras = preamble.split(/\n{2,}/)
      if (paras.length > 1) {
        problem = paras[0].trim()
        solutionParts.push(paras.slice(1).join('\n\n').trim())
      }
    }
  }

  const solutionFull = solutionParts.join('\n\n').trim() || null
  if (!solutionFull) return { problem, solution: null, overflow: null }
  if (solutionFull.length <= SOLUTION_MAX) return { problem, solution: solutionFull, overflow: null }
  return {
    problem,
    solution: clampText(solutionFull, SOLUTION_MAX),
    overflow: solutionFull,
  }
}

/**
 * A headed section as markdown that still renders as markdown: the bold
 * label on its own line, then the content as a BLOCK. The old inline
 * `**Title** — content` join put a numbered list's first item on the label
 * line, so every renderer (GitHub PR body, the review packet) lost the list.
 */
function sectionDigest(s: Section & { title: string }): string {
  return `**${s.title.trim()}**\n\n${s.content.trim()}`
}

/** Split markdown into sections at `#`-headings and standalone `**Bold**` label lines. */
function splitSections(text: string): Section[] {
  const lines = text.split('\n')
  const sections: Section[] = []
  let current: Section = { title: null, content: '' }
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line) ?? /^\*\*([^*]+)\*\*:?\s*$/.exec(line)
    if (heading) {
      sections.push(current)
      current = { title: heading[1], content: '' }
    } else {
      current.content += (current.content ? '\n' : '') + line
    }
  }
  sections.push(current)
  return sections
}

function cleanInline(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim()
}

function clampText(s: string, max: number): string {
  const trimmed = s.trim()
  if (trimmed.length <= max) return trimmed
  const cut = trimmed.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return `${cut.slice(0, lastSpace > max / 2 ? lastSpace : max).trimEnd()} …`
}
