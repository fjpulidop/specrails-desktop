#!/usr/bin/env node
// Mobile test benchmark: Test in Mobile Device (build → upload → boot → install → launch) on real iOS and
// Android apps, against a running Specrails (the dev app by default), cold and warm.
//
//   node scripts/benchmark/mobile.mjs --cases mb-blear:ios,mb-architecture-samples:android --mode both --out /tmp/m.jsonl
//
// cold: no build output of the project (its Xcode DerivedData under Specrails' mobile-build, its Gradle
//       build/ folders) and every Tapflow device shut down; the Mac's shared caches (SwiftPM, Gradle, the
//       simulator runtimes) stay, like a person's second project.
// warm: the same case again right after (outputs, device and app already there).
// Each result: outcome, wall time, the run's phase timings (build.*, deliver.<platform>.*), the failure.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, index, all) => {
  if (arg.startsWith('--')) pairs.push([arg.slice(2), all[index + 1] && !all[index + 1].startsWith('--') ? all[index + 1] : 'true'])
  return pairs
}, []))
const home = args.home ?? path.join(os.homedir(), '.specrails-dev')
const port = Number(args.port ?? 4300)
const mode = args.mode ?? 'both'
const out = args.out ?? path.join(os.tmpdir(), `mobile-bench-${Date.now()}.jsonl`)
const timeoutMs = Number(args.timeoutMin ?? 45) * 60_000
const label = args.label ?? 'run'
const token = fs.readFileSync(path.join(home, '.specrails', 'desktop.token'), 'utf8').trim()
const base = `http://127.0.0.1:${port}/api`

async function api(method, route, body) {
  const res = await fetch(`${base}${route}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  if (!res.ok) throw new Error(`${method} ${route} → ${res.status}: ${json?.error ?? text.slice(0, 200)}`)
  return json
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Removes the project's own build output (cold). */
function clean(projectPath, platform) {
  if (platform === 'ios') {
    const id = crypto.createHash('sha256').update(fs.realpathSync(projectPath)).digest('hex').slice(0, 16)
    fs.rmSync(path.join(home, '.specrails', 'mobile-build', id), { recursive: true, force: true })
    return
  }
  // Gradle: every build/ folder of the project (not .gradle caches outside it).
  const found = execFileSync('find', [projectPath, '-type', 'd', '-name', 'build', '-path', '*/build', '-not', '-path', '*/node_modules/*', '-prune'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  for (const dir of found) if (fs.existsSync(path.join(path.dirname(dir), 'build.gradle')) || fs.existsSync(path.join(path.dirname(dir), 'build.gradle.kts'))) fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(path.join(projectPath, '.gradle'), { recursive: true, force: true })
}

/** Shuts every Tapflow device down (cold boots), waiting until none runs. */
async function shutDownDevices() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await api('GET', '/resources')
    const devices = (snapshot.categories.find((c) => c.id === 'tapflow')?.items ?? []).filter((item) => item.deviceId)
    if (!devices.length) return
    for (const device of devices) await api('POST', `/resources/devices/${encodeURIComponent(device.deviceId)}/shutdown`).catch(() => undefined)
    await sleep(8_000)
  }
}

async function runCase(project, platform, kind) {
  if (kind === 'cold') { clean(project.path, platform); await shutDownDevices() }
  const started = Date.now()
  const { runId } = await api('POST', `/projects/${project.id}/mobile-test/start`, { target: { kind: 'checkout' }, platforms: [platform] })
  let view = null
  while (Date.now() - started < timeoutMs) {
    await sleep(3_000)
    view = await api('GET', `/projects/${project.id}/mobile-test/runs/${runId}`).catch(() => view)
    if (view && view.state !== 'running') break
  }
  const wallMs = Date.now() - started
  return {
    label, at: new Date(started).toISOString(), project: project.slug, platform, kind, runId,
    outcome: view?.state === 'running' ? 'timeout' : view?.state ?? 'unknown', wallMs,
    timings: view?.timings ?? null,
    detail: view?.state === 'launched' ? null : (view?.detail ?? view?.summary ?? null),
    command: view?.command ?? null,
  }
}

const projects = await api('GET', '/projects')
const list = Array.isArray(projects) ? projects : projects.projects
const cases = String(args.cases ?? '').split(',').filter(Boolean).map((spec) => {
  const [slug, platform] = spec.split(':')
  const project = list.find((p) => p.slug === slug)
  if (!project) throw new Error(`No project ${slug}`)
  return { project, platform }
})
const kinds = mode === 'both' ? ['cold', 'warm'] : [mode]
const repeat = Number(args.repeat ?? 1)
console.log(`mobile bench → ${out}`)
for (const { project, platform } of cases) {
  for (let r = 0; r < repeat; r++) {
    for (const kind of kinds) {
      let row
      try { row = await runCase(project, platform, kind) } catch (err) { row = { label, project: project.slug, platform, kind, outcome: 'error', detail: err.message } }
      fs.appendFileSync(out, `${JSON.stringify(row)}\n`)
      const phases = row.timings ? Object.entries(row.timings).map(([k, v]) => `${k}=${(v / 1000).toFixed(1)}s`).join(' ') : ''
      console.log(`${row.project} ${platform} ${kind}: ${row.outcome} ${row.wallMs ? `${(row.wallMs / 1000).toFixed(1)}s` : ''} ${phases}${row.detail ? ` — ${String(row.detail).slice(0, 200)}` : ''}`)
    }
  }
}
