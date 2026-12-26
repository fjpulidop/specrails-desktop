import type { SampleDefinition, SampleLocale, SampleRecord } from './domain'

/** Filesystem effects the sample needs. */
export interface SampleFilesPort {
  homeDir(): string
  join(...parts: string[]): string
  readonly sep: string
  /** Absolute, symlink-resolved when it exists. */
  resolve(target: string): string
  exists(target: string): boolean
  /** Create the directory (recursively) and write every file under it. */
  writeTree(root: string, files: Record<string, string>): void
  remove(target: string): void
  isGitRepo(target: string): boolean
}

/** `git init` + an initial commit, whatever the machine's git identity. */
export interface SampleGitPort {
  initWithCommit(dir: string, message: string): Promise<void>
}

export interface SampleProjectRef {
  id: string
  name: string
  path: string
}

/** The sample's Specs in the registered project, where that project keeps every other. */
export interface SampleSpecsPort {
  /** Writes them, saved. Answers their numbers, in catalog order. */
  install(project: SampleProjectRef, sample: SampleDefinition, locale: SampleLocale): Promise<number[]>
  /** Saves the ones that an older version left as cards alone, unless somebody has changed them since. */
  complete(project: SampleProjectRef, sample: SampleDefinition, specIds: readonly number[]): Promise<void>
}

/** The project registry, narrowed to what the sample flow needs. */
export interface SampleProjectsPort {
  /** Adds it, and tells nobody yet. */
  register(input: { path: string; name: string }): SampleProjectRef
  /** Tells the open windows of it. They read what it has at once, so it has to have it all. */
  announce(projectId: string): void
  unregister(projectId: string): void
  isRegistered(projectId: string): boolean
  get(projectId: string): SampleProjectRef | null
}

/** Durable, app-wide record of the created sample (one at a time). */
export interface SampleStatePort {
  read(): SampleRecord | null
  write(record: SampleRecord): void
  clear(): void
}
