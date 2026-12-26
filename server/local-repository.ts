import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { RepositoryValidationError } from './project-repositories'
import { safeFolderName } from './modules/workspace-setup'
import { isPathSafe } from './util/path-safety'

/** What makes a commit of Specrails' own carry its name, before the order of git. */
export const SPECRAILS_SIGNS = ['-c', 'user.name=Specrails', '-c', 'user.email=builder@specrails.dev']

const execFileAsync = promisify(execFile)

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, timeout: 30_000, windowsHide: true })
}

/**
 * A brand-new local Git repository: a new folder (parents created, never an
 * existing folder or a system directory), `main`, a README and a first commit
 * (worktrees need one). Same commit identity as the Project Builder. On a
 * failure after the folder was reserved, only that folder is removed.
 */
export async function createEmptyGitRepository(input: { destination?: unknown; name?: unknown }): Promise<string> {
  if (typeof input.destination !== 'string' || !path.isAbsolute(input.destination.trim())) {
    throw new RepositoryValidationError('Choose an absolute destination path for the new repository folder')
  }
  const target = path.resolve(input.destination.trim())
  const name = (typeof input.name === 'string' && safeFolderName(input.name)) || path.basename(target)
  if (!isPathSafe(target) || !isPathSafe(path.dirname(target))) throw new RepositoryValidationError('Creating repositories in system directories is not allowed')
  await fs.mkdir(path.dirname(target), { recursive: true }).catch(() => { /* mkdir below reports it */ })
  try { await fs.mkdir(target) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new RepositoryValidationError('The destination already exists. Choose a new folder.', 'destination_exists', 409)
    throw new RepositoryValidationError('Cannot create the destination folder', 'repository_create_failed', 500)
  }
  try {
    await git(target, ['init', '-b', 'main'])
    await fs.writeFile(path.join(target, 'README.md'), `# ${name}\n`, 'utf8')
    await git(target, ['add', 'README.md'])
    await git(target, [...SPECRAILS_SIGNS, 'commit', '-m', 'Initial commit'])
    return target
  } catch {
    await fs.rm(target, { recursive: true, force: true })
    throw new RepositoryValidationError('Could not initialise the Git repository.', 'repository_create_failed', 500)
  }
}
