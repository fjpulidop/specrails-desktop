import { describe, expect, it } from 'vitest'
import i18n, { loadLanguage } from '../../../lib/i18n'
import { inboxItemText } from '../lib/inbox-item-text'
import { inboxAttentionCopy, inboxAttentionText } from '../hooks/useInboxAttention'
import type { InboxItem } from '../lib/inbox-model'

const mk = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'p1:stopped:12', projectId: 'p1', projectName: 'Alpha', kind: 'stopped', title: 'Add login', detail: 'The Spec limit was spent',
  at: new Date().toISOString(), version: 'v', action: 'open-spec', subjectId: '12', conversationId: null, specId: 12, ...over,
})
const text = (item: InboxItem) => inboxItemText(item, i18n.t.bind(i18n))

describe('one wording per inbox item (row, notification)', () => {
  it('names a reached limit by the limit, with its figures, and says the work is paused', () => {
    const limit = mk({ id: 'p1:limit:project:day', kind: 'limit', action: 'raise-limit', title: 'Daily limit reached', detail: null, specId: null, limit: { scope: 'project', period: 'day', limitUsd: 5, spentUsd: 5.12, resetsAt: '' } })
    expect(text(limit)).toEqual({ title: 'Project daily limit reached', kindLabel: 'Work paused', detail: '$5.12 of $5.00 spent' })
    // The notification says the same words, never the server's raw title.
    expect(inboxAttentionText(limit)).toEqual({ title: 'Work paused', body: 'Alpha · Project daily limit reached · $5.12 of $5.00 spent' })
  })

  it('says why a Spec stopped in the person\'s language, and as it was written when the agent or the person wrote it', async () => {
    const stopped = (rule: string, reason: string): InboxItem => mk({ detail: reason, stop: { rule, reason } }), spent = stopped('budget', 'This Spec has used its 4 hours.')
    expect(text(spent)).toEqual({ title: 'Add login', kindLabel: 'Spec stopped', detail: 'The time or the spend set for this Spec is used up. Its work is where it was.' })
    expect(inboxAttentionText(spent).body).toBe('Alpha · Add login · The time or the spend set for this Spec is used up. Its work is where it was.')
    await loadLanguage('es')
    expect(inboxItemText(spent, i18n.getFixedT('es')).detail).toBe('Se agotó el tiempo o el gasto fijado para esta Spec. Su trabajo sigue donde estaba.')
    expect(inboxItemText(stopped('personOnly', 'Falta la clave de prueba del pago.'), i18n.getFixedT('es')).detail).toBe('Falta la clave de prueba del pago.')
    // Its agent could not work: why, which is what they can do something about.
    const cannot = (code: string, reason = 'Its agent could not be started on this computer.'): string | null => inboxItemText(mk({ stop: { rule: 'noProgress', reason, code } }), i18n.getFixedT('es')).detail
    expect(cannot('signin')).toMatch(/^Su agente no podía trabajar: tu proveedor de IA te pide que inicies sesión\./)
    expect(cannot('failed', 'The model does not exist.')).toBe('Su agente fallaba una y otra vez antes de hacer nada. Esto es lo que decía: «The model does not exist.»')
    expect(cannot('one-of-a-later-version')).toBe('El mismo fallo volvía una y otra vez y nada avanzaba.')
    // A rule that this version does not know, and an item that names none.
    expect(text(stopped('laterRule', 'Something new.')).detail).toBe('Something new.')
    expect(text(mk()).detail).toBe('The Spec limit was spent')
  })

  it('says which Spec of a plan could not start, and why in the app\'s words', () => {
    const held = (heldStart: object): InboxItem => mk({ kind: 'chain', detail: 'Spec #4 could not be started: …', chain: { id: 'K1', name: 'Checkout', standing: 'held', heldReason: 'Spec #4 could not be started: …', heldStart: { spec: 4, reason: 'No checkout.', ...heldStart }, done: 0, total: 2 } })
    expect(text(held({ code: 'built-elsewhere', details: ['Tower'] })).detail).toBe('#4 could not start. It is being built on Tower. Open it to continue here.')
    expect(text(held({})).detail).toBe('#4 could not start. No checkout.')
  })

  it('tells a delivery that waits for the word from one that review findings still block', () => {
    expect(text(mk({ kind: 'delivery', detail: null, delivery: { waits: 'word' } }))).toMatchObject({ kindLabel: 'Ready: waits for your word', detail: null })
    expect(text(mk({ kind: 'delivery', detail: null, delivery: { waits: 'findings', findings: ['f1'] } })).kindLabel).toBe('Review findings still block it')
  })

  it('tells an Intent that waits for their yes from one that waits for an answer, and a plan of several from both', async () => {
    const intent = (over: Partial<InboxItem> = {}): InboxItem => mk({ kind: 'intent', title: 'Export the customers', detail: null, intent: { asks: 0 }, ...over })
    expect(text(intent())).toEqual({ title: 'Export the customers', kindLabel: 'An Intent waits for your word', detail: null })
    expect(text(intent({ intent: { asks: 1 } })).kindLabel).toBe('One question waits for you')
    expect(text(intent({ intent: { asks: 2 }, action: 'open-chain' })).kindLabel).toBe('2 questions wait for you')
    expect(text(intent({ action: 'open-chain' })).kindLabel).toBe('A plan waits for your word')
    expect(inboxAttentionText(intent({ intent: { asks: 1 } }))).toEqual({ title: 'One question waits for you', body: 'Alpha · Export the customers' })
    await loadLanguage('es')
    expect(inboxItemText(intent(), i18n.getFixedT('es')).kindLabel).toBe('Un Intent espera tu visto bueno')
  })

  it('says that a yes that waited did not go ahead and why, in their language', async () => {
    const lapsed = (over: object, more: Partial<InboxItem> = {}): InboxItem => mk({ kind: 'intent', title: 'Export the customers', detail: null, intent: { asks: 0, lapsed: { why: 'changed', reason: '', ...over } }, ...more })
    expect(text(lapsed({}))).toEqual({ title: 'Export the customers', kindLabel: 'Your yes did not go ahead', detail: 'It has changed since. Read it again and decide' })
    expect(text(lapsed({ why: 'marks' }, { action: 'open-chain' })).detail).toBe('Auto Check would still change something in it')
    // What it asks them is said with its own words.
    expect(text(lapsed({ why: 'asks' }, { detail: 'Who can export?' })).detail).toBe('Who can export?')
    expect(text(lapsed({ why: 'refused', code: 'to-decide', reason: 'x' })).detail).toBe('There is something to decide before it can start')
    expect(text(lapsed({ why: 'refused', code: 'repository_has_no_commits', reason: 'x' })).detail).toBe('This project’s repository has no commits yet. Make the first one, and build it again.')
    expect(inboxAttentionText(lapsed({ why: 'unread' }))).toEqual({ title: 'Your yes did not go ahead', body: 'Alpha · Export the customers · It could not be read. Say yes again to have it read once more' })
    await loadLanguage('es')
    expect(inboxItemText(lapsed({}), i18n.getFixedT('es'))).toMatchObject({ kindLabel: 'Tu sí no ha seguido adelante', detail: 'Ha cambiado desde entonces. Vuelve a leerlo y decide' })
  })

  it('says in the person\'s language that a mission has no title yet', () => {
    const mission = mk({ kind: 'mission', action: 'open-mission', title: 'Untitled mission', untitled: true, detail: null })
    expect(inboxItemText(mission, i18n.getFixedT('es')).title).toBe('Misión sin título')
    expect([text(mission).title, inboxAttentionCopy(mission).subject, inboxAttentionText(mission).body]).toEqual(['Untitled mission', 'Untitled mission', 'Alpha · Untitled mission · Waiting ended. Retry when the network is back.'])
  })

  it('says who was building it when that computer is not one of the person\'s any more', async () => {
    const abandoned = mk({ kind: 'abandoned', detail: null, computer: 'Tower' })
    expect(text(abandoned)).toEqual({ title: 'Add login', kindLabel: 'Nobody is building it any more', detail: 'Tower was building it and is no longer one of your computers. You can continue it here.' })
    expect(inboxAttentionText(abandoned).body).toBe('Alpha · Add login · Tower was building it and is no longer one of your computers. You can continue it here.')
    await loadLanguage('es')
    expect(inboxItemText(abandoned, i18n.getFixedT('es'))).toMatchObject({ kindLabel: 'Ya no la construye nadie', detail: 'La estaba construyendo Tower, que ya no es uno de tus ordenadores. Puedes seguir aquí.' })
  })

  it('says why something they agreed to could not start, in their language when the app has words for it', async () => {
    const start = (over: NonNullable<InboxItem['start']>): InboxItem => mk({ kind: 'start', detail: over.reason, start: over })
    expect(text(start({ reason: 'git worktree add failed' }))).toEqual({ title: 'Add login', kindLabel: 'It could not start', detail: 'git worktree add failed' })
    await loadLanguage('es')
    const empty = start({ reason: 'This repository has no commits yet.', code: 'repository_has_no_commits' }), closed = start({ reason: 'Specrails closed before it started.', code: 'closed-before-start' })
    expect([empty, closed].map((item) => inboxItemText(item, i18n.getFixedT('es')).detail)).toEqual(['El repositorio de este proyecto aún no tiene ningún commit. Haz el primero y vuelve a construirla.', 'Specrails se cerró antes de que empezara.'])
  })

  it('says how to sign in to what the Specs built alone wait for, and gives the words of whoever failed only when they are all there is', async () => {
    const said = 'Failed to authenticate. API Error: 401 {"type":"error"}'
    const engine = (over: Partial<NonNullable<InboxItem['engine']>>, title = 'Claude', detail = said): InboxItem => mk({ id: 'p1:engine:claude', kind: 'engine', action: 'retry-engine', title, detail, engine: { of: 'claude', why: 'signin', ...over } })
    const signIn = engine({ command: 'claude auth login' })
    expect(text(signIn)).toEqual({ title: 'Claude', kindLabel: 'Sign-in needed', detail: 'Run claude auth login in a terminal on this computer, then press “Retry”. Every Spec that waits for it goes on.' })
    expect(inboxAttentionText(signIn)).toEqual({ title: 'Sign-in needed', body: 'Alpha · Claude · Run claude auth login in a terminal on this computer, then press “Retry”. Every Spec that waits for it goes on.' })
    // One with a key has nothing to type.
    expect(text(engine({ of: 'gemini' }, 'Gemini'))).toEqual({ title: 'Gemini', kindLabel: 'Sign-in needed', detail: 'Sign in to Gemini on this computer, then press “Retry”. Every Spec that waits for it goes on.' })
    expect(text(engine({ of: 'codex', why: 'engine' }, 'Codex', 'spawn codex ENOENT'))).toEqual({ title: 'Codex', kindLabel: 'The agent keeps failing', detail: 'spawn codex ENOENT' })
    expect(text(engine({ of: 'git', command: 'gh auth login' }, 'Git'))).toMatchObject({ title: 'Git', kindLabel: 'Git needs you', detail: expect.stringContaining('Run gh auth login in a terminal') })
    // Signing in does not unlock the key that it signs with: only git says what to do.
    expect(text(engine({ of: 'git' }, 'Git', 'error: gpg failed to sign the data'))).toEqual({ title: 'Git', kindLabel: 'Git needs you', detail: 'error: gpg failed to sign the data' })
    await loadLanguage('es')
    expect(inboxItemText(signIn, i18n.getFixedT('es'))).toMatchObject({ kindLabel: 'Falta iniciar sesión', detail: 'Ejecuta claude auth login en un terminal de este ordenador y pulsa «Reintentar». Seguirán todas las Specs que lo esperan.' })
  })

  it('words an amendment, in the person\'s language', async () => {
    const amendment = mk({ kind: 'amendment', detail: 'No network in the tests' })
    expect(text(amendment)).toMatchObject({ kindLabel: 'Change to a criterion asked', detail: 'No network in the tests' })
    await loadLanguage('es')
    expect(inboxItemText(amendment, i18n.getFixedT('es'))).toMatchObject({ kindLabel: 'Piden cambiar un criterio', detail: 'No network in the tests' })
  })
})
