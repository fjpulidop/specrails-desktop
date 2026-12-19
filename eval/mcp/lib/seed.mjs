// Fixture projects and Specs, created through the isolated app's HTTP API (the same
// routes the app's windows use). Repositories are throwaway, with local bare remotes
// under the work dir.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createRepo } from './repos.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Register a repository as a project; an already registered path answers with its id. */
export async function registerProject(api, repoPath, providers = ['claude']) {
  const res = await api.post('/projects', { path: repoPath, providers })
  if (res.status === 201 || res.status === 200) return (res.data.project ?? res.data).id
  if (res.status === 409) {
    const list = await api.get('/projects')
    const rows = Array.isArray(list.data) ? list.data : list.data?.projects ?? []
    // The server stores the real path (/private/tmp/… on macOS for /tmp/…).
    const real = p => { try { return fs.realpathSync(p) } catch { return p } }
    const hit = rows.find(p => p.path === repoPath || real(p.path) === real(repoPath))
    if (hit) return hit.id
  }
  throw new Error(`register ${repoPath}: ${res.status} ${JSON.stringify(res.data).slice(0, 300)}`)
}

/** A registered project `{ id, slug, name, path }` for `name` (idempotent). */
export async function seedProject(api, workDir, name, { files } = {}) {
  const repo = createRepo({ name, ...(files ? { files } : {}) }, workDir)
  const id = await registerProject(api, repo, ['claude'])
  // Ready once its Specs answer (the project's context is set up in the background).
  for (let i = 0; i < 120; i++) {
    if ((await api.get(`/projects/${id}/spec-records`)).status === 200) break
    await sleep(500)
  }
  // Registering installs Specrails' agent files into the repository; a real project commits them.
  commitInstalled(repo)
  const projects = await api.get('/projects')
  const row = (projects.data?.projects ?? projects.data ?? []).find(p => p.id === id)
  return { id, slug: row?.slug ?? name, name: row?.name ?? name, path: repo }
}

/** Commit whatever setup left uncommitted in a seeded repository (no-op when clean). */
export function commitInstalled(repo) {
  const git = (...args) => spawnSync('git', ['-c', 'user.name=Specrails eval', '-c', 'user.email=eval@specrails.invalid', ...args], { cwd: repo, encoding: 'utf8' })
  if (!git('status', '--porcelain').stdout.trim()) return false
  git('add', '-A')
  if (git('commit', '-q', '-m', 'chore: add the Specrails setup').status !== 0) return false
  // The throwaway local bare remote (createRepo), so checkouts branch from the same base.
  git('push', '-q', 'origin', 'HEAD')
  return true
}

/** A card (read as an Intent until its fields are complete). Returns its number. */
export async function seedSpec(api, project, { title, description = '', priority }) {
  const res = await api.post(`/projects/${project.id}/tickets`, { title, description, ...(priority ? { priority } : {}) })
  if (res.status >= 300) throw new Error(`seed spec: ${res.status} ${JSON.stringify(res.data).slice(0, 200)}`)
  return (res.data.ticket ?? res.data).id
}

/** What a small Intent says, in the person's words (their criteria are accepted as written). */
export const intentOf = (title, { criterion } = {}) => ({
  title,
  problem: `People ask for: ${title.toLowerCase()}.`,
  outcome: `${title} works and is covered by a test.`,
  criteria: [{ text: criterion ?? `${title}: a test of it passes with npm test.`, kind: 'checkable' }],
})

/** A saved Spec: a card, its Intent written by the person, then saved (the scripted reader marks nothing). */
export async function seedSavedSpec(api, project, title, options = {}) {
  const id = await seedSpec(api, project, { title, description: `${title}.` })
  const edit = await api.put(`/projects/${project.id}/tickets/${id}/record/intent`, intentOf(title, options))
  if (edit.status >= 300) throw new Error(`seed intent: ${edit.status} ${JSON.stringify(edit.data).slice(0, 300)}`)
  const save = await api.post(`/projects/${project.id}/tickets/${id}/record/save`, {})
  if (save.status >= 300 || save.data?.record?.state !== 'saved') throw new Error(`seed save: ${save.status} ${JSON.stringify(save.data).slice(0, 300)}`)
  return id
}

/**
 * A Spec built alone that stopped: saved, started alone, then stopped because it needs what only a person has
 * (the stop an agent on a rail asks for). Returns its number and the reason.
 */
export async function seedStoppedSpec(api, project, title, reason) {
  const id = await seedSavedSpec(api, project, title)
  const start = await api.post(`/projects/${project.id}/tickets/${id}/build/start`, { mode: 'alone' })
  if (start.status >= 300) throw new Error(`seed start: ${start.status} ${JSON.stringify(start.data).slice(0, 300)}`)
  const stop = await api.post(`/projects/${project.id}/tickets/${id}/build/stop`, { reason })
  if (stop.status >= 300) throw new Error(`seed stop: ${stop.status} ${JSON.stringify(stop.data).slice(0, 300)}`)
  return { id, reason }
}

/** The Spec of a card (`{ record, persisted, summary, rules }`), or null. */
export async function record(api, project, id) {
  const res = await api.get(`/projects/${project.id}/tickets/${id}/record`)
  return res.status === 200 ? res.data : null
}

export async function tickets(api, project) {
  const res = await api.get(`/projects/${project.id}/tickets`)
  return res.status === 200 ? res.data.tickets ?? [] : []
}

export async function trashedTickets(api, project) {
  const res = await api.get(`/projects/${project.id}/tickets/trash`)
  return res.status === 200 ? res.data.tickets ?? res.data.items ?? [] : []
}

/** Poll `probe()` until `done(value)`; returns the last value. */
export async function until(probe, done, { timeoutMs = 240_000, everyMs = 1500 } = {}) {
  const t0 = Date.now()
  let value
  while (Date.now() - t0 < timeoutMs) {
    value = await probe()
    if (done(value)) return value
    await sleep(everyMs)
  }
  throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s (last: ${JSON.stringify(value)?.slice(0, 200)})`)
}

/**
 * The 100-project seed (S10 and the load probe): `count` plain projects, most
 * with a few cards, registered in batches.
 */
export async function seedManyProjects(api, workDir, count = 100, { prefix = 'fleet', specsEach = 3, batch = 8 } = {}) {
  // The fleet is reused across runs: registering 100 projects sets each one up in the background and would load
  // every later scenario. Keep one project per name (an earlier run may have registered a duplicate), create only
  // the missing ones.
  const listed = await api.get('/projects').catch(() => null)
  const rows = (listed?.data?.projects ?? listed?.data ?? []).filter(p => new RegExp(`^${prefix}-\\d{3}$`).test(String(p.name ?? '')))
  const kept = new Map()
  for (const row of [...rows].sort((a, b) => (a.slug === a.name ? 0 : 1) - (b.slug === b.name ? 0 : 1))) {
    if (kept.has(row.name)) await api.call('DELETE', `/projects/${row.id}`).catch(() => null)
    else kept.set(row.name, { id: row.id, slug: row.slug ?? row.name, name: row.name, path: row.path })
  }
  const names = Array.from({ length: count }, (_, k) => `${prefix}-${String(k + 1).padStart(3, '0')}`)
  const missing = names.filter(name => !kept.has(name))
  for (let i = 0; i < missing.length; i += batch) {
    const made = await Promise.all(missing.slice(i, i + batch).map(async name => {
      const project = await seedProject(api, workDir, name)
      for (let s = 0; s < specsEach; s++) await seedSpec(api, project, { title: `${name} task ${s + 1}`, description: 'Routine maintenance.' })
      return project
    }))
    for (const project of made) kept.set(project.name, project)
  }
  return names.map(name => kept.get(name))
}
