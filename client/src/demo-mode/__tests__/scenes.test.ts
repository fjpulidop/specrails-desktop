import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { automaticTurnKey } from '../../features/missions/components/AgentAutomaticTurn'
import { LANGUAGE_IDS } from '../../lib/i18n'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { missionWorld, newMission } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { openedOn, type Scene } from '../world/scene'
import { sceneFor, sceneIds } from '../world/scenes'

const NOW = Date.parse('2026-12-10T09:00:00Z')
const LANGUAGES = LANGUAGE_IDS
const original = window.fetch

/** What a person reads of a scene, in order. */
function words(scene: Scene): string[] {
  const list = [
    ...scene.records.flatMap(record => [record.title, record.problem, record.outcome, ...record.criteria.map(({ text }) => text)]),
    ...scene.tickets.map(({ title }) => title),
    // What Specrails tells an agent by itself is one quiet line on the screen, in the app's own words.
    ...scene.missions.flatMap(({ conversation, messages }) => [conversation.title ?? '', ...messages.filter(row => !automaticTurnKey(row)).map(({ content }) => content)]),
    ...(scene.chains ?? []).map(({ name }) => name),
    ...(scene.jira?.issues ?? []).flatMap(({ title, description }) => [title, description]),
  ]
  return list
}

describe('the scenes', () => {
  beforeAll(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
  afterAll(() => { vi.useRealTimers(); missionWorld.reset(); window.fetch = original })

  it('opens the first one when the page asks for none it knows', () => {
    expect(sceneFor(null, 'en').id).toBe('intent')
    expect(sceneFor('tour', 'en').id).toBe('intent')
  })

  it('opens on the mission that the page names, when it has it', () => {
    const scene = sceneFor('companion', 'en')
    expect(scene.opens).toBeUndefined()
    expect(openedOn(scene, 'demo-mission-55')).toMatchObject({ id: 'companion', mode: 'agent', opens: 'demo-mission-55' })
    expect(openedOn(scene, 'demo-mission-0')).toBe(scene)
    expect(openedOn(scene, null)).toBe(scene)
  })

  it.each(sceneIds())('%s tells the same in every language of the app, each in its own words', id => {
    const english = sceneFor(id, 'en')
    for (const language of LANGUAGES) {
      const scene = sceneFor(id, language)
      expect(scene.id).toBe(id)
      expect(scene.records.map(record => [record.id, record.state, record.criteria.length]), language).toEqual(english.records.map(record => [record.id, record.state, record.criteria.length]))
      expect(scene.missions.map(({ messages }) => messages.length), language).toEqual(english.missions.map(({ messages }) => messages.length))
      expect(Object.keys(scene.builds), language).toEqual(Object.keys(english.builds))
      const [here, there] = [words(scene), words(english)]
      expect(here, language).toHaveLength(there.length)
      if (language === 'en') continue
      const same = here.filter((text, index) => text.length > 24 && text === there[index])
      expect(same, `${id} in ${language}`).toEqual([])
    }
  })

  it('names a mission opened in the page as none that is there already', () => {
    demoServer.open(sceneFor('rails', 'en'), { pace: 0 })
    const before = missionWorld.list().length, { id } = missionWorld.open('One'), next = id.replace(/\d+$/, number => `${Number(number) + 1}`)
    missionWorld.add(newMission(next, 'One of the scene', new Date().toISOString()), [])
    expect(missionWorld.open('Another').id).not.toBe(next)
    expect(missionWorld.list()).toHaveLength(before + 3)
  })

  it.each(sceneIds())('%s answers what its screens ask, about its own work', async id => {
    installDemoFetchInterceptor()
    const scene = sceneFor(id, 'en')
    demoServer.open(scene, { pace: 0 })
    const ask = async (path: string) => { const answer = await demoServer.answer('GET', path, {}); expect(answer, path).toMatchObject({ status: 200 }); return answer!.body as Record<string, unknown> }
    const project = (scene.projects ?? [DEMO_PROJECT])[0]!.id
    expect((await ask('/api/projects')).projects).toHaveLength((scene.projects ?? [DEMO_PROJECT]).length)
    for (const path of ['tickets', 'spec-records', 'spec-rails', 'spec-chains', 'spending', 'invocations', 'budget/caps', ...(scene.records[0] && !scene.homes ? [`tickets/${scene.records[0].id}/attachments`] : [])]) await ask(`/api/projects/${project}/${path}`)
    await ask('/api/agent/conversations')
    // Its spending names its own Specs and missions, never those of another scene.
    const { rows } = await ask(`/api/projects/${project}/invocations`) as { rows: Array<{ ticket_id: number | null; ticket_title: string | null }> }
    const known = new Set([...words(scene), ...(scene.spending?.projects ?? []).flatMap(item => [...item.specs.map(({ title }) => title), ...item.missions])])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter(({ ticket_title: title }) => title !== null && !known.has(title))).toEqual([])
    // What only waits to be built has cost nothing.
    const built = new Set(scene.records.filter(({ mode }) => mode).map(({ id }) => id))
    expect(rows.filter(({ ticket_id: id }) => id !== null && !built.has(id))).toEqual([])
  })

  it.each(LANGUAGES)('says in %s what each Spec of its boards is about, beyond its title', language => {
    for (const id of sceneIds()) for (const { title, problem, outcome, criteria } of sceneFor(id, language).records) {
      expect(new Set([title, problem, outcome, ...criteria.map(({ text }) => text)]).size, `${id}: ${title}`).toBe(criteria.length + 3)
    }
  })
})
