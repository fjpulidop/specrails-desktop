// Nights that nobody thought of: the network, the service, the session, the plan, git, the lid, the app and the person, each at any
// moment. From five in the morning everything works. At noon each Spec that the person did not stop is delivered; and on the way no
// Spec had two turns at once, no more worked than there were places, and nobody was asked twice for the same thing.
import { MISSING, unattended, WORDS, type Answer, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { PERSON } from '../../../specs/domain/spec-history'
import { stopByPerson } from '../../runtime/stop-build'

let app: Unattended
afterEach(async () => { await app.ends() })

/** Always the same numbers for the same night. */
function dice(seed: number): () => number { let state = seed >>> 0; return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const FAILS: Answer[] = [{ kind: 'fails', ...WORDS.overloaded }, { kind: 'fails', ...WORDS.signedOut }, { kind: 'fails', ...WORDS.limitWithoutHour }, { kind: 'fails', ...WORDS.silent }, { kind: 'fails', ...WORDS.overloaded, minutes: 8 }, { kind: 'fails', text: 'Execution error: unexpected end of stream (code 17)' }]
const HAPPENS = [['network', 0.12], ['engine', 0.3], ['engine is back', 0.42], ['git', 0.5], ['app', 0.58], ['lid', 0.66], ['writes', 0.74], ['stops', 0.79], ['launches', 0.84]] as const

describe('a night of any kind', () => {
  it.each([2, 7, 15, 21, 33, 60])('number %i', { timeout: 60_000 }, async seed => {
    const next = dice(seed), places = 1 + Math.floor(next() * 3), stopped = new Set<string>(), isAway = new Map<string, Answer>()
    app = await unattended({ places, everyMs: 60_000, projects: ['shop', 'blog'] })
    const specs = Array.from({ length: 3 + Math.floor(next() * 4) }, () => { const project = next() < 0.6 ? 'shop' : 'blog'; return { project, id: app.rail(project, { provider: next() < 0.75 ? 'claude' : 'codex' }) } })
    const providerOf = (conversationId: string): string => (app.db.prepare('SELECT provider FROM agent_conversations WHERE id = ?').get(conversationId) as { provider: string }).provider
    let isOver = false
    app.engine.answers = turn => {
      const away = isAway.get(providerOf(turn.conversationId))
      if (away) return away
      if (turn.text.includes('How is it going?')) return { kind: 'idles', minutes: 1 }
      const minutes = 3 + Math.floor(next() * 25)
      return { kind: 'works', minutes, delivers: isOver || next() < 0.5 }
    }
    const askedFor = (): Array<string | undefined> => ['shop', 'blog'].flatMap(project => app.inbox(project)).filter(({ kind }) => kind === 'engine').map(({ engine }) => engine?.of)
    for (let quarter = 0; quarter < 28; quarter++) {
      const roll = next(), pick = specs[Math.floor(next() * specs.length)]!, provider = next() < 0.7 ? 'claude' : 'codex', name = `${pick.project}/${pick.id}`
      const happens = HAPPENS.find(([, until]) => roll < until)?.[0], { env, projectId } = app.projects.get(pick.project)!, { state } = app.record(pick.id, pick.project)
      if (happens === 'network') app.network = app.network === 'up' ? next() < 0.7 ? 'down' : 'portal' : 'up'
      if (happens === 'engine') isAway.set(provider, FAILS[Math.floor(next() * FAILS.length)]!)
      if (happens === 'engine is back') isAway.delete(provider)
      if (happens === 'git') app.told.missing = app.told.missing ? null : next() < 0.6 ? MISSING.github : MISSING.gitSignedOut
      if (happens === 'app') { await app.closesApp(); if (next() < 0.5) await app.sleeps({ minutes: 5 + Math.floor(next() * 60) }); await app.opensApp() }
      if (happens === 'lid') await app.sleeps({ minutes: 5 + Math.floor(next() * 90) })
      if (happens === 'writes' && state === 'building') app.writes(pick.id, `How is it going? (${quarter})`, pick.project)
      if (happens === 'stops' && state === 'building') { stopByPerson(PERSON, env, projectId, pick.id, id => { app.manager.abort(id) }); stopped.add(name) }
      if (happens === 'launches' && state === 'stopped') { app.launch(pick.project, pick.id); stopped.delete(name) }
      for (let part = 0; part < 3; part++) { await app.goesBy({ minutes: 5 }); expect(new Set(askedFor()).size).toBe(askedFor().length) }
    }
    isAway.clear(); app.told.missing = null; app.network = 'up'; isOver = true
    await app.goesBy({ hours: 7 })
    expect(specs.map(({ project, id }) => [id, app.record(id, project).state, app.record(id, project).stop?.rule]))
      .toEqual(specs.map(({ project, id }) => stopped.has(`${project}/${id}`) ? [id, 'stopped', 'person'] : [id, 'delivered', undefined]))
    expect(app.engine.peak).toBeLessThanOrEqual(places + 1)
    expect([askedFor(), app.failures]).toEqual([[], []])
  })
})
