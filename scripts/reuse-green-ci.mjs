// Nothing is tested twice. A push whose files are identical (same git tree) to a
// commit with a green push run of the same workflow in this repository reuses that
// result and skips the slow jobs; so does a release commit, which only moves the
// version of a commit that has one. The workflow itself is part of the tree, so an
// identical tree was checked by identical rules. Anything else, an API error
// included, runs everything. Used by ci.yml, windows-parity.yml and mcp-eval.yml.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { githubJson } from './release-policy.mjs'

/** The files release-please writes. */
const RELEASE_FILES = ['.release-please-manifest.json', 'CHANGELOG.md', 'package-lock.json', 'package.json']
const VERSIONED = ['package-lock.json', 'package.json']

function withoutVersion(text) {
  const { version: _version, ...rest } = JSON.parse(text)
  if (rest.packages?.['']) delete rest.packages[''].version
  return JSON.stringify(rest)
}

/** Whether a commit changes nothing but the version and the changelog. `before` and `after` read a file on each side. */
export function isReleaseCommit(files, before, after) {
  return files.length > 0 && files.every(file => RELEASE_FILES.includes(file))
    && VERSIONED.filter(file => files.includes(file)).every(file => withoutVersion(before(file)) === withoutVersion(after(file)))
}

/** The trees whose green result stands for HEAD: its own and, for a release commit, its parent's. */
export function reusableTrees(cwd = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  const trees = [git('rev-parse', 'HEAD^{tree}').trim()]
  try {
    const files = git('diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD').split('\n').filter(Boolean)
    const at = ref => file => git('show', `${ref}:${file}`)
    if (isReleaseCommit(files, at('HEAD^1'), at('HEAD'))) trees.push(git('rev-parse', 'HEAD^1^{tree}').trim())
  } catch { /* No parent, or a file that only one side has: only its own tree counts. */ }
  return trees
}

/** The green push run of this repository that checked exactly one of `trees`, or null. */
export function greenRunFor(runs, { repository, trees }) {
  return runs.find(run => run.event === 'push' && run.status === 'completed' && run.conclusion === 'success'
    && run.repository?.full_name === repository && run.head_repository?.full_name === repository
    && trees.includes(run.head_commit?.tree_id)) ?? null
}

/** Only a push reuses a result, and only one of its own workflow. */
export async function reusableRun({ eventName, workflowRef, repository, trees, request = githubJson }) {
  if (eventName !== 'push') return null
  const workflow = /\/\.github\/workflows\/([\w-]+\.yml)@/.exec(workflowRef ?? '')?.[1]
  if (!workflow) throw new Error('Unknown workflow.')
  const result = await request(`/repos/${repository}/actions/workflows/${workflow}/runs?event=push&status=success&per_page=100`)
  return greenRunFor(result.workflow_runs, { repository, trees })
}

async function main() {
  const { GITHUB_EVENT_NAME: eventName, GITHUB_WORKFLOW_REF: workflowRef, GITHUB_REPOSITORY: repository, GITHUB_OUTPUT: output } = process.env
  let run = null
  try {
    run = await reusableRun({ eventName, workflowRef, repository, trees: reusableTrees() })
    console.log(run ? `This already passed: ${run.html_url}` : 'Nothing to reuse: running everything.')
  } catch (error) {
    console.log(`Could not look for an earlier result (${error.message}): running everything.`)
  }
  if (output) fs.appendFileSync(output, `green=${run ? 'true' : 'false'}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
