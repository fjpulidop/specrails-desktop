import i18n from 'i18next'
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGE_IDS, loadLanguage, setLanguage } from '../../../../lib/i18n'
import { aboutWords, byHandWords, elapsedWords, goneSince, lastNoticeWords, missionPlaceWords, noticeWords, otherInFull, ownershipWords, reasonWords, placeWords, problemWords, syncWords, valueWords } from '../cloud-words'
import type { CloudErrorCode, CloudNotice, CloudView, ConflictView, NoticeEnd, ProfileView, SyncProblem, UntrustedView } from '../types'
import { cloudProject, profile } from './cloud-fixtures'

const t = i18n.getFixedT('en', 'cloudProfiles') as TFunction<'cloudProfiles'>
const conflict = (over: Partial<ConflictView>): ConflictView => ({ id: 'x', projectId: 'p', about: { kind: 'spec', key: '12', title: 'Export' }, path: [], kept: null, other: null, inForce: 'here', canChoose: true, at: '', ...over })

describe('the cloud in the person’s words', () => {
  it('says how up to date a profile is', () => {
    expect(syncWords(t, profile('w', 'W'))).toBe('Up to date')
    expect(syncWords(t, profile('w', 'W', { state: 'syncing', pending: 1 }))).toBe('Uploading 1 change')
    expect(syncWords(t, profile('w', 'W', { state: 'offline', pending: 3 }))).toBe('No connection: 3 changes to upload')
    expect(syncWords(t, profile('w', 'W', { state: 'offline' }))).toBe('No connection')
    expect(syncWords(t, profile('w', 'W', { state: 'attention' }))).toBe('Needs your attention')
  })

  it('names what a clash is about, where in it, and each side', () => {
    expect(aboutWords(t, conflict({}))).toBe('Spec #12 “Export”')
    expect(aboutWords(t, conflict({ about: { kind: 'settings' } }))).toBe('Project settings')
    expect(placeWords(t, conflict({ path: ['record', 'criteria', 'C3', 'text'] }))).toBe('Criterion C3 · Text')
    expect(placeWords(t, conflict({ path: ['card', 'priority'] }))).toBe('Priority')
    expect(placeWords(t, conflict({ path: ['somethingNew'] }))).toBe('somethingNew')
    expect(placeWords(t, conflict({}))).toBe('All of it')
    expect(valueWords(t, null)).toBe('Deleted')
    expect(valueWords(t, { title: 'x' })).toBe('Kept, with changes')
    expect(valueWords(t, ['a', 'b'], ['constraints'])).toBe('a\nb')
    expect(valueWords(t, false, ['enabled'])).toBe('No')
    expect(valueWords(t, '', ['text'])).toBe('Empty')
    expect(valueWords(t, { id: 'C3', text: 'It is fast.' }, ['criteria', 'C3'])).toBe('It is fast.')
  })

  it('names a setting as Settings does, and its value without the signs of a file', () => {
    const place = (kind: ConflictView['about']['kind'], ...path: string[]) => placeWords(t, conflict({ about: { kind }, path }))
    expect(place('settings', 'settings', 'integrationBranch')).toBe('Integration branch')
    expect(place('settings', 'budgets', 'day')).toBe(i18n.t('commands:palette.settings.entries.projectBudget.label'))
    expect(place('preferences', 'ui_theme')).toBe('Appearance and theme')
    expect(place('preferences', 'terminal.fontSize')).toBe(i18n.t('commands:palette.settings.entries.terminalProject.label'))
    // One that has no name on screen is not shown by its stored one.
    expect(place('settings', 'settings', 'somethingNew')).toBe('')
    expect(valueWords(t, { mode: 'custom', servers: ['a', 'b'] }, ['settings', 'x'])).toBe('mode: custom\nservers: a, b')
  })

  it('says why something of a shared project cannot be done, and nothing about any other refusal', () => {
    expect(ownershipWords(t, 'cloud-not-ready', [], '')).toMatch(/not up to date/)
    expect(ownershipWords(t, 'cloud-slow-down', [], '')).toBe('Too much has been asked of Specrails Cloud in a short time. Try again in a moment.')
    expect(ownershipWords(t, 'built-elsewhere', ['Office'], '')).toMatch(/Office/)
    expect(ownershipWords(t, 'built-elsewhere', [], 'as it was said')).toBe('as it was said')
    expect(ownershipWords(t, 'foreign-pull-request', ['https://github.com/someone/else/pull/3'], '')).toBe('Its pull request does not belong to any repository of this project, so nothing was done to it.')
    expect(ownershipWords(t, 'delivered-elsewhere', ['Office'], '')).toMatch(/delivered from Office/)
    expect(ownershipWords(t, 'not_found', [], '')).toBeNull()
  })

  it('says in the app\'s language what it means to have taken over a Spec, and leaves alone what somebody wrote', async () => {
    // As `ownership-handover.test.ts` has them.
    const nothing = 'Taken over from St. Mary. MacBook. What it had not delivered stays on that computer.', url = 'https://github.com/acme/shop/pull/7'
    expect(reasonWords(t, nothing)).toBe(nothing)
    await setLanguage('es')
    const es = i18n.getFixedT('es', 'cloudProfiles') as TFunction<'cloudProfiles'>
    await setLanguage('en')
    expect(reasonWords(es, nothing)).toBe('La tenía St. Mary. MacBook. Lo que no hubiera entregado se queda en ese ordenador.')
    expect(reasonWords(es, `Taken over from MacBook. Its work so far is in ${url}.`)).toBe(`La tenía MacBook. Lo que llevaba hecho está en ${url}.`)
    expect(reasonWords(es, 'Taken over from MacBook. Its work so far is in the branch spec/7.')).toBe('La tenía MacBook. Lo que llevaba hecho está en spec/7.')
    expect(reasonWords(es, 'I need the key of the shop.')).toBe('I need the key of the shop.')
  })

  it('says in the app\'s language why something waits in a project that went on only here', async () => {
    // As `left-alone.test.ts` has them: a Spec, a chain, and one that nobody knows who was building.
    const there = 'St. Mary. MacBook was building it when this project went on only on this computer. Start it to build it here.'
    const reasons = [there, there.replace('Start', 'Launch'), 'It was not being built here when this project went on only on this computer. Launch it to build it here.']
    const local = 'when this project became a local project. Start it to build it here.'
    expect(reasons.map((reason) => reasonWords(t, reason))).toEqual([`St. Mary. MacBook was building it ${local}`, `St. Mary. MacBook was building it ${local}`, `It was not being built here ${local}`])
    await setLanguage('es')
    const es = i18n.getFixedT('es', 'cloudProfiles') as TFunction<'cloudProfiles'>
    await setLanguage('en')
    expect(reasons.map((reason) => reasonWords(es, reason))).toEqual([
      ...Array<string>(2).fill('St. Mary. MacBook la estaba construyendo cuando este proyecto pasó a estar solo en este ordenador. Iníciala para construirla aquí.'),
      'No se estaba construyendo aquí cuando este proyecto pasó a estar solo en este ordenador. Iníciala para construirla aquí.',
    ])
  })

  it('says where a mission is, and for how long its agent has been working there', () => {
    const now = Date.parse('2026-12-23T10:00:00Z')
    const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
    expect([0.5, 1, 59, 60, 150, 26 * 60].map((minutes) => elapsedWords(ago(minutes), now))).toEqual(['', '1 min', '59 min', '1 hr', '2 hr', '1 day'])
    expect(elapsedWords('not a date', now)).toBe('')
    const tower = { computerId: 't', name: 'Tower' }
    expect(missionPlaceWords(t, tower)).toBe('On Tower')
    expect(missionPlaceWords(t, { ...tower, name: '' })).toBe('On another computer')
    expect(missionPlaceWords(t, { ...tower, workingSince: ago(3) })).toBe('Working on Tower')
    expect(missionPlaceWords(t, { ...tower, workingSince: ago(3) }, '3 min')).toBe('Working on Tower for 3 min')
    expect(ownershipWords(t, 'mission-elsewhere', ['Tower'], '')).toBe('The mission is on Tower now. Open it to continue here.')
  })

  it('tells of a computer that has said nothing for a while, not of one seen a moment ago', () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
    expect(goneSince(ago(5))).toBeNull()
    expect(goneSince(null)).toBeNull()
    const long = ago(20)
    expect(goneSince(long)).toBe(long)
  })

  it('says what went with the state of a Spec or a chain as its own screen does', () => {
    const delivery = { prUrl: 'https://example.test/pull/2', commits: ['c1'], deliveredAt: '2026-12-22T10:00:00Z', pullRequests: [{ repositoryId: 'api', branch: 'spec-12', local: true }] }
    const clash = conflict({ path: ['record', 'delivery'], other: delivery, together: { state: 'delivered', delivery, mode: 'alone' }, canChoose: false })
    expect(otherInFull(t, clash)).toBe('State: Delivered\nDelivery: https://example.test/pull/2\nspec-12\nHow it is built: On a rail')
    expect(placeWords(t, clash)).toBe('Delivery')
    expect(valueWords(t, 'stopped', ['record', 'state'])).toBe('Stopped')
    expect(valueWords(t, 'running', ['state'], 'chain')).toBe('Working')
    expect(valueWords(t, { rule: 'budget', reason: 'x', at: '' }, ['record', 'stop'])).toMatch(/is used up/)
    expect(valueWords(t, { rule: 'other', reason: 'As it was said', at: '' }, ['record', 'stop'])).toBe('As it was said')
    expect([valueWords(t, 'A2', ['record', 'criteria', 'C1', 'retiredBy']), valueWords(t, null, ['record', 'criteria', 'C1', 'retiredBy'])]).toEqual(['Retired', 'Active'])
    // In the settings the same word is only a name.
    expect(valueWords(t, 'custom', ['settings', 'mode'], 'settings')).toBe('custom')
  })

  it('gives the whole of what is gone as text to keep', async () => {
    const record = { id: 12, title: 'Export', problem: 'It is lost.', outcome: 'It is kept.', criteria: [{ id: 'C1', text: 'As a file.' }, { id: 'C2', text: 'In a second.' }], constraints: ['No server.'], outOfScope: [], proofs: [{ id: 'x' }] }
    expect(otherInFull(t, conflict({ other: { uid: 'u', card: {}, record } }))).toBe('Title: Export\nProblem: It is lost.\nOutcome: It is kept.\nCriteria:\nC1. As a file.\nC2. In a second.\nConstraints: No server.')
    expect(otherInFull(t, conflict({ other: { uid: 'u', card: { title: 'Old', description: 'Of before.' } } }))).toBe('Title: Old\nDescription: Of before.')
    expect(otherInFull(t, conflict({ about: { kind: 'chain', key: 'K1' }, other: { id: 'K1', name: 'First', specs: [3, 4] } }))).toBe('Name: First\nSpecs in order:\n3\n4')
    expect(otherInFull(t, conflict({ other: null }))).toBe('Deleted')
    await loadLanguage('fr')
    const criteria = [{ id: 'C1', text: 'Un fichier.' }]
    expect(otherInFull(i18n.getFixedT('fr', 'cloudProfiles'), conflict({ other: { uid: 'u', card: {}, record: { title: 'Export', criteria: [...criteria, { id: 'C2', text: 'Une seconde.' }] } } })))
      .toBe('Titre\u00a0: Export\nCritères\u00a0:\nC1. Un fichier.\nC2. Une seconde.')
  })

  it('says what is wrong, and with what when it is of one project', () => {
    const say = (problem: SyncProblem) => problemWords(t, problem, ['Shop', 'Shop: old'])
    expect(say({ code: 'too_large', detail: 'Shop #12' })).toBe('Shop #12 is too big for the cloud. It stays on this computer; everything else goes on as usual.')
    expect(say({ code: 'local', detail: 'Shop: ENOENT, no such file' })).toMatch(/^Some files of Shop could not/)
    expect(say({ code: 'local', detail: 'Shop: old #3: EACCES' })).toMatch(/^Some files of Shop: old #3 could not/)
    expect(say({ code: 'number', detail: 'Shop K2' })).toMatch(/the number of Shop K2/)
    expect(say({ code: 'server', detail: 'internal' })).toMatch(/something unexpected/)
    expect(say({ code: 'format' })).toMatch(/A newer version/)
    for (const code of Object.keys({ format: 1, too_large: 1, full: 1, no_key: 1, server: 1, local: 1, number: 1 } satisfies Record<SyncProblem['code'], 1>)) expect(i18n.exists(`cloudProfiles:problem.${code}`), code).toBe(true)
  })

  it('tells what happened by itself', () => {
    const at = '', say = (notice: Omit<Extract<CloudNotice, { code: 'taken' }>, 'at' | 'projectId'> | Omit<Extract<CloudNotice, { code: 'removed' }>, 'at' | 'projectId'> | Omit<Extract<CloudNotice, { code: 'settings' }>, 'at' | 'projectId'> | Omit<Extract<CloudNotice, { code: 'unchained' }>, 'at' | 'projectId'>) => noticeWords(t, { at, projectId: 'p', ...notice } as CloudNotice)
    expect(say({ code: 'taken', item: { spec: 4 }, computer: 'Office' })).toBe('Spec #4 is now being built on Office. Here it stopped.')
    expect(say({ code: 'taken', item: { spec: 4 }, computer: 'Office', kept: 2 })).toBe('Spec #4 is now being built on Office. Here it stopped. 2 changes that were only here wait for you to decide.')
    expect(say({ code: 'removed', computer: 'Office' })).toBe('Office took this project out of the cloud. Here it goes on as a local project.')
    expect(say({ code: 'removed', computer: '' })).toBe('This project is no longer in the cloud. Here it goes on as a local project.')
    expect(say({ code: 'unchained', spec: 7, chain: 'K2' })).toMatch(/Spec #7 .* in the chain K2\./)
    expect(noticeWords(t, { at, projectId: 'p', code: 'not_cloned', names: ['web', 'docs'] })).toMatch(/could not be cloned here: web, docs\. Once they are on this computer/)
    const out = (why: 'full' | 'too_large', name: string) => noticeWords(t, { at, projectId: '', code: 'missions_out', why, name })
    expect([out('full', 'Work'), out('too_large', 'Checkout')]).toEqual([expect.stringMatching(/^The missions of Work do not all fit/), expect.stringMatching(/^The mission “Checkout” is too big for the cloud/)])
    expect(noticeWords(t, { at, projectId: '', code: 'travels_more' })).toMatch(/^The missions of the projects you share, .* now reach your other computers too\./)
    // A lot of them do not fill the screen: how many more there are is said.
    const unusable = (computer: string, ...items: Extract<CloudNotice, { code: 'unusable' }>['items']) => noticeWords(t, { at, projectId: 'p', code: 'unusable', computer, items })
    expect(unusable('Office', { kind: 'spec', key: '12', title: 'Export' }, { kind: 'mission', key: 'm' })).toBe('Some of what Office saved in the cloud is not valid and is not used here: Spec #12 “Export”, Mission. What was on this computer stays as it was.')
    expect(unusable('', { kind: 'settings' })).toBe('Some of what is saved in the cloud is not valid and is not used here: Project settings. What was on this computer stays as it was.')
    expect(unusable('Office', ...Array.from({ length: 40 }, (_, at) => ({ kind: 'spec' as const, key: String(at + 1) })))).toContain('Spec #4, Spec #5 and 35 more. What was')
    const unopened = (count: number, ...items: Extract<CloudNotice, { code: 'unopened' }>['items']) => noticeWords(t, { at, projectId: '', code: 'unopened', name: 'Work', count, items })
    expect(unopened(3, { kind: 'spec', key: '12', title: 'Export' })).toBe('Some of what the cloud has in Work does not open and is not used here: Spec #12 “Export”. What was on this computer stays as it was.')
    expect(unopened(2)).toBe('2 things in Work do not open in the cloud and are not used here. This computer never had them.')
    // Why it failed is said as it is to whoever waits for the answer; what the cloud's server calls it is not.
    const notOpened = (why: CloudErrorCode, detail: string) => noticeWords(t, { at, projectId: '', code: 'not_opened', name: 'Shop', why, detail })
    expect(notOpened('clone_failed', 'fatal: repository not found')).toBe('Shop could not be opened on this computer. The repository could not be cloned. fatal: repository not found')
    expect(notOpened('server', 'internal')).toBe('Shop could not be opened on this computer. The cloud could not do it. Try again in a while.')
    // Only the names a person knows from Settings.
    expect(say({ code: 'settings', kind: 'settings', names: ['settings', 'budgets', 'checks'] })).toBe(`Project settings: what was different here is now as in the cloud (${[i18n.t('commands:palette.settings.entries.projectBudget.label'), i18n.t('commands:palette.settings.entries.verificationCommands.label')].join(', ')}).`)
    expect(say({ code: 'settings', kind: 'instructions', names: ['text'] })).toBe('Project instructions: what was different here is now as in the cloud.')
    for (const why of Object.keys({ other_key: 1, removed: 1, unknown: 1 } satisfies Record<UntrustedView['why'], 1>)) expect(i18n.exists(`cloudProfiles:untrusted.${why}`), why).toBe(true)
  })

  it('says why a project of a whole profile is for the person', () => {
    const at = (remote: string | null) => cloudProject('web', 'work', null, { name: 'Web', remote })
    expect(byHandWords(t, at('gitlab.com/acme/web'))).toBe('It is at gitlab.com/acme/web, and Specrails only clones from GitHub.')
    expect(byHandWords(t, at(null), [])).toBe('It has no address to clone it from.')
    // One that may be here already is a question before it is a clone.
    expect(byHandWords(t, at('github.com/acme/web'), ['Ops'])).toBe('On this computer, Ops is from the same repository. If it is the same project, open it with that one; if not, give it a copy of its own.')
  })

  it('says how the last notice to a phone went, whether it was a test, and what puts it right', () => {
    const at = new Date().toISOString(), last = (how: NoticeEnd, test = false) => lastNoticeWords(t, { at, how, test })
    expect(last('taken')).toBe('The last one was sent less than a minute ago.')
    expect(last('taken', true)).toBe('The test was sent less than a minute ago. If it did not show, check whether the phone is silencing notices.')
    expect(last('unreachable', true)).toContain('for lack of connection')
    expect(last('no_pass')).toContain('Opening Companion on it renews it.')
    // Its app makes another way in by itself.
    for (const how of ['gone', 'refused'] as const) expect(last(how)).toContain('Opening Companion on it puts it right.')
  })

  it('has words for every state and every refusal, in every language, and never the code itself', async () => {
    const signIn: Record<NonNullable<CloudView['signInError']>, true> = { access_denied: true, not_invited: true, no_room: true, blocked: true, slow_down: true, github_unavailable: true, too_many_computers: true, failed: true, signed_out: true }
    const problems: Record<SyncProblem['code'], 'named' | 'whole'> = { format: 'whole', no_key: 'whole', waiting_key: 'whole', waiting_seal: 'whole', older_cloud: 'whole', too_large: 'named', full: 'named', server: 'named', local: 'named', number: 'named' }
    const states: Record<ProfileView['sync']['state'], string> = { synced: 'synced', syncing: 'updating', offline: 'offline', attention: 'attention' }
    const kinds: Record<ConflictView['about']['kind'], true> = { meta: true, spec: true, chain: true, settings: true, rules: true, instructions: true, preferences: true, mission: true, spend: true }
    const untrusted: Record<UntrustedView['why'], true> = { other_key: true, removed: true, unknown: true }
    const codes: Record<CloudErrorCode | 'unreachable', true> = { disabled: true, bad_request: true, not_found: true, signed_out: true, waiting: true, offline: true, server: true, not_invited: true, refused: true, letters_differ: true, only_key: true, no_recovery: true, wrong_recovery_code: true, recovery_damaged: true, profile_exists: true, too_many_profiles: true, too_many_phones: true, already_shared: true, other_repository: true, clone_failed: true, folder: true, numbers_taken: true, cannot_choose: true, opening: true, keys_unsupported: true, no_key: true, keys_busy: true, only_key_there: true, blocked: true, slow_down: true, account_unsupported: true, name_differs: true, not_all_here: true, not_compared: true, notices_off: true, not_yet: true, earlier_version: true, nothing_asked: true, too_many_orders: true, unreachable: true }
    const keys = [
      ...Object.keys(codes).map((code) => `errors.${code}`), 'errors.spec', ...Object.keys(signIn).map((code) => `account.failed.${code}`), ...Object.values(states).map((state) => `sync.${state}`), ...Object.keys(kinds).map((kind) => `item.${kind}`),
      ...Object.keys(untrusted).map((why) => `untrusted.${why}`), ...Object.entries(problems).flatMap(([code, how]) => [`problem.${code}`, ...(how === 'named' ? [`problem.named.${code}`] : [])]),
      ...['title', 'goes', 'stays', 'forever', 'typeName', 'confirm', 'missing', 'missingWhy', 'closedProfile', 'anyway', 'done'].map((key) => `deleteAccount.${key}`), 'account.delete', 'account.privacy',
      ...['send', 'on', 'off', 'phoneOff', 'test', 'last.taken', 'last.tested', 'last.unreachable', 'last.no_pass', 'last.not_taken'].map((key) => `phones.notices.${key}`), 'computers.removeFinish',
      'notices.renumbered.spec', 'notices.renumbered.chain', 'notices.taken', 'notices.removed', 'notices.removedBy', 'notices.notCloned', 'notices.unchained', 'notices.notOpened', 'notices.missionsFull', 'notices.missionTooLarge', 'notices.travelsMore', 'notices.unusable', 'notices.unusableBy', 'notices.unopened', 'notices.unopenedNew_one', 'notices.unopenedNew_other', 'notices.andMore', 'notices.settings', 'notices.settingsNamed',
    ]
    const ofSpecs = ['cloudOffline', 'cloudNotReady', 'cloudSlowDown', 'builtElsewhere', 'deliveredElsewhere', 'renumbered', 'earlierWorkElsewhere'].map((key) => `errors.${key}`)
    const read = async (language: string, file: string): Promise<(key: string) => unknown> => {
      const { default: words } = await import(`../../../../locales/${language}/${file}.json`) as { default: object }
      return (key) => key.split('.').reduce<unknown>((part, name) => (part as Record<string, unknown> | undefined)?.[name], words)
    }
    for (const language of LANGUAGE_IDS) {
      const [cloud, specs] = [await read(language, 'cloudProfiles'), await read(language, 'specPanel')]
      for (const [of, key] of [...keys.map((key) => [cloud, key] as const), ...ofSpecs.map((key) => [specs, key] as const)]) {
        const words = of(key)
        expect(typeof words === 'string' && words.trim() !== '' && !/[a-z]_[a-z]/.test(words), `${language} ${key}: ${String(words)}`).toBe(true)
      }
    }
  })
})
