import fs from 'fs'
import os from 'os'
import path from 'path'
import { defaultGitRunner, type GitRunner } from '../../../worktree-manager'
import { defineIntent } from '../../specs/domain/intent-card'
import { SPECRAILS } from '../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, saveSpec, type SpecFound } from '../../specs/domain/spec-record'
import { readSpecRecord } from '../../specs/runtime/spec-record-store'
import { changeSpec, createIntentCard, specHash, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import { SAMPLE_LOCALES, SAMPLE_SETTING_KEY, type SampleDefinition, type SampleLocale, type SampleRecord, type SampleSpecDefinition } from '../domain'
import type { SampleFilesPort, SampleGitPort, SampleProjectRef, SampleSpecsPort, SampleStatePort } from '../ports'

/** Filesystem adapter (real disk; `home` is injectable for tests). */
export function createSampleFiles(home: () => string = os.homedir): SampleFilesPort {
  const resolve = (target: string): string => {
    const absolute = path.resolve(target)
    try { return fs.realpathSync(absolute) } catch {
      // A path that does not exist yet: resolve its nearest existing ancestor so
      // a symlinked parent (macOS /var -> /private/var) compares like the home dir.
      const parent = path.dirname(absolute)
      if (parent === absolute) return absolute
      return path.join(resolve(parent), path.basename(absolute))
    }
  }
  return {
    homeDir: () => home(),
    join: (...parts) => path.join(...parts),
    sep: path.sep,
    resolve,
    exists: (target) => fs.existsSync(target),
    writeTree(root, files) {
      for (const [relative, content] of Object.entries(files)) {
        const file = path.join(root, ...relative.split('/'))
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, content, 'utf-8')
      }
    },
    remove: (target) => fs.rmSync(target, { recursive: true, force: true }),
    isGitRepo: (target) => fs.existsSync(path.join(target, '.git')),
  }
}

/** git adapter: `init -b main` + one commit with a fixed, machine-independent identity. */
export function createSampleGit(git: GitRunner = defaultGitRunner): SampleGitPort {
  const identity = ['-c', 'user.name=Specrails Sample', '-c', 'user.email=sample@specrails.invalid', '-c', 'commit.gpgsign=false']
  const must = async (args: string[], cwd: string): Promise<void> => {
    const result = await git.run(args, cwd)
    if (result.code !== 0) throw new Error((result.stderr || result.stdout || `git ${args[0]} failed`).trim())
  }
  return {
    async initWithCommit(dir, message) {
      await must(['init', '-b', 'main'], dir)
      await must(['add', '-A'], dir)
      await must([...identity, 'commit', '-m', message], dir)
    },
  }
}

interface SampleSpecsHost {
  /** Where a project keeps its Specs, as every route of that project finds them. */
  specsOf(project: SampleProjectRef): SpecRecordsEnv
  /** The commit each of these places is at now. */
  commitsOf(project: SampleProjectRef, places: SpecFound['places']): Promise<SpecFound['commits']>
  /** A Spec changed, and its card with it: whoever is looking is told. */
  changed(project: SampleProjectRef, env: SpecRecordsEnv, change: SpecChange): void
}

/** Which Spec of the sample a card is, and in which language: the line of its card is the same in every version. */
function writtenAs(sample: SampleDefinition, summary: string | null | undefined): { spec: SampleSpecDefinition; locale: SampleLocale } | undefined {
  return SAMPLE_LOCALES.flatMap((locale) => sample.specs.map((spec) => ({ spec, locale }))).find(({ spec, locale }) => sample.texts[locale][spec.key].summary === summary)
}

/**
 * Specs adapter: each one is defined and saved with the same functions as a Spec that comes out of
 * a conversation, so it is shown, built and proved like any other.
 */
export function createSampleSpecs({ specsOf, commitsOf, changed }: SampleSpecsHost): SampleSpecsPort {
  /** One moment for all of them: the board shows what changed last first, and these are read in their own order. */
  const atOnce = (project: SampleProjectRef): SpecRecordsEnv => {
    const at = new Date().toISOString()
    return { now: () => at, ...specsOf(project) }
  }
  /** `card`: the one it is written on, when an older version left it. */
  async function save(env: SpecRecordsEnv, project: SampleProjectRef, sample: SampleDefinition, spec: SampleSpecDefinition, locale: SampleLocale, card?: number): Promise<number> {
    const text = sample.texts[locale][spec.key]
    const places = spec.places.map((place, index) => ({ ...place, why: text.places[index]! })).filter((place) => fs.existsSync(path.join(project.path, place.path)))
    const commits = await commitsOf(project, places)
    const id = card ?? createIntentCard(SPECRAILS, env, { title: text.title }).record.id
    const change = changeSpec(SPECRAILS, env, id, (intent, at) => {
      const defined = defineIntent(intent, {
        title: text.title, problem: text.problem, outcome: text.outcome,
        criteria: text.criteria.map((criterion, index) => ({ ...criterion, kind: index === spec.judged ? 'judgement' : 'checkable' })),
        constraints: [...text.constraints], outOfScope: [...text.outOfScope], decisions: [text.decision],
        found: { places, today: text.today, commands: [...sample.commands] },
        // The page of a sample that lacks one of its files is an older one, and it does not open by itself.
        ...(places.length === spec.places.length ? { seeing: text.seeing } : {}),
        small: spec.small,
      }, 'agent', at, { commits })
      return saveSpec(applyReaderPass(acceptCriteria(defined, undefined, at), [], specHash, at), at, env.repositories?.())
    }, (ticket) => {
      if (card === undefined) Object.assign(ticket, { short_summary: text.summary, priority: spec.priority, labels: [...spec.labels] })
      // An older version wrote on it an effort, which no other Spec has, and that somebody had made it by hand.
      else Object.assign(ticket, { metadata: {}, created_by: 'hub', source: 'hub' })
    })
    changed(project, env, change)
    return id
  }
  return {
    async install(project, sample, locale) {
      const env = atOnce(project), ids: number[] = []
      for (const spec of sample.specs) ids.push(await save(env, project, sample, spec, locale))
      return ids
    },
    async complete(project, sample, specIds) {
      const env = atOnce(project)
      for (const id of specIds) {
        const ticket = readStore(env.ticketStorePath).tickets[String(id)]
        const isUntouched = ticket?.status === 'todo' && ticket.updated_at === ticket.created_at && !readSpecRecord(env.projectHome, id)
        const written = isUntouched ? writtenAs(sample, ticket.short_summary) : undefined
        if (written) await save(env, project, sample, written.spec, written.locale, id)
      }
    },
  }
}

interface SettingsDb {
  get(key: string): string | undefined
  set(key: string, value: string): void
}

/** App-wide record in desktop_settings (one sample at a time). */
export function createSampleState(settings: SettingsDb): SampleStatePort {
  return {
    read() {
      const raw = settings.get(SAMPLE_SETTING_KEY)
      if (!raw) return null
      try {
        const value = JSON.parse(raw) as Partial<SampleRecord>
        if (typeof value.projectId !== 'string' || typeof value.path !== 'string' || typeof value.sampleId !== 'string') return null
        return {
          sampleId: value.sampleId,
          projectId: value.projectId,
          path: value.path,
          specIds: Array.isArray(value.specIds) ? value.specIds.filter((id): id is number => typeof id === 'number') : [],
          createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
        }
      } catch { return null }
    },
    write: (record) => settings.set(SAMPLE_SETTING_KEY, JSON.stringify(record)),
    clear: () => settings.set(SAMPLE_SETTING_KEY, ''),
  }
}
