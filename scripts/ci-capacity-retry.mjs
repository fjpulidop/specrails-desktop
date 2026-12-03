// Re-runs a CI or Desktop Release run's failed jobs when the only failures are jobs GitHub never
// started for lack of hosted runner capacity (macOS arm64 queues): those jobs
// end `cancelled` with the annotation "The job was not acquired by Runner …".
// A real failure, a timeout or a cancellation anyone asked for is never retried,
// and a run is retried at most MAX_ATTEMPTS - 1 times. Run by
// .github/workflows/ci-capacity-retry.yml on a failed CI workflow_run.
import { pathToFileURL } from 'node:url'

export const MAX_ATTEMPTS = 3
/** CI's summary gate, which fails whenever any other job did not succeed. */
export const GATE_JOB = 'test'
const NOT_STARTED = /not acquired by Runner|capacity constraints/i

/**
 * jobs: the run's latest-attempt jobs ({ id, name, conclusion }); annotations:
 * jobId → annotation messages; attempt: the run's attempt number.
 * Returns { retry, reason, jobs } where jobs names the capacity-cancelled ones.
 */
export function decideRetry({ jobs, annotations, attempt, maxAttempts = MAX_ATTEMPTS }) {
  if (attempt >= maxAttempts) return { retry: false, reason: `attempt ${attempt} of ${maxAttempts}`, jobs: [] }
  const failed = jobs.filter((job) => job.name !== GATE_JOB && job.conclusion && !['success', 'skipped', 'neutral'].includes(job.conclusion))
  if (!failed.length) return { retry: false, reason: 'no job other than the gate failed', jobs: [] }
  const real = failed.filter((job) => job.conclusion !== 'cancelled' || !(annotations[job.id] ?? []).some((message) => NOT_STARTED.test(message)))
  if (real.length) return { retry: false, reason: `real failures: ${real.map((job) => `${job.name} (${job.conclusion})`).join(', ')}`, jobs: [] }
  return { retry: true, reason: `GitHub never started ${failed.length} job(s)`, jobs: failed.map((job) => job.name) }
}

async function github(path, { method = 'GET', token } = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  })
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}`)
  return response.status === 204 || response.status === 201 ? null : response.json()
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, RUN_ID: runId, RUN_ATTEMPT: rawAttempt } = process.env
  if (!token || !repo || !/^\d+$/.test(runId ?? '') || !/^\d+$/.test(rawAttempt ?? '')) throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY, RUN_ID and RUN_ATTEMPT are required')
  const jobs = []
  for (let page = 1; ; page += 1) {
    const body = await github(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100&page=${page}`, { token })
    jobs.push(...body.jobs)
    if (body.jobs.length < 100) break
  }
  const annotations = {}
  for (const job of jobs.filter((entry) => entry.conclusion === 'cancelled')) {
    annotations[job.id] = (await github(`/repos/${repo}/check-runs/${job.id}/annotations`, { token })).map((annotation) => annotation.message ?? '')
  }
  const decision = decideRetry({ jobs, annotations, attempt: Number(rawAttempt) })
  console.log(`${decision.retry ? 'Retrying' : 'Not retrying'}: ${decision.reason}${decision.jobs.length ? ` (${decision.jobs.join(', ')})` : ''}`)
  if (decision.retry) await github(`/repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`, { method: 'POST', token })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
