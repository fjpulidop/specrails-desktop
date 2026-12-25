/**
 * What became of the places seen while a Spec was defined, for whoever builds it: its
 * copy may start from a later commit than the one they were read at, and lacks what the
 * person had not committed. Read from git; what cannot be told is not said.
 */
import { execFileSync } from 'child_process'
import type { SpecFound } from '../../specs/domain/spec-record'
import type { BriefingFacts } from '../domain/instructions'
import type { SpecWorkspace } from './spec-workspace'

type Place = SpecFound['places'][number]

/** Of `paths`, the ones that are not in `checkout` as they were at `commit`. All of them when it does not have that commit. */
function changedSince(checkout: string, commit: string, paths: string[]): string[] {
  try {
    return execFileSync('git', ['--literal-pathspecs', 'diff', '--name-only', '--no-renames', '-z', commit, '--', ...paths], { cwd: checkout, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean)
  } catch { return paths }
}
/** A place may be a folder: something changed inside it. */
const within = (changed: readonly string[], place: string): boolean => changed.some(file => file === place || file.startsWith(`${place.replace(/\/+$/, '')}/`))

export function foundSince(found: SpecFound | undefined, workspace: Pick<SpecWorkspace, 'repositories'>): NonNullable<BriefingFacts['place']> {
  const homeOf = (place: Place): string => place.repositoryId ?? workspace.repositories[0]!.id
  const changed = new Map<string, string[]>(), unsaved = new Map<string, string[]>()
  for (const { repositoryId, sha, uncommitted } of found?.commits ?? []) {
    const checkout = workspace.repositories.find(repository => repository.id === repositoryId), paths = found!.places.filter(place => homeOf(place) === repositoryId).map(place => place.path)
    if (uncommitted?.length) unsaved.set(repositoryId, uncommitted)
    if (checkout && paths.length) changed.set(repositoryId, changedSince(checkout.path, sha, paths))
  }
  return place => within(unsaved.get(homeOf(place)) ?? [], place.path) ? 'not-in-copy' : within(changed.get(homeOf(place)) ?? [], place.path) ? 'changed' : undefined
}
