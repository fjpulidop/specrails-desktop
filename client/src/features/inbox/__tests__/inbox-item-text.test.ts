import { describe, expect, it } from 'vitest'
import i18n, { loadLanguage } from '../../../lib/i18n'
import { inboxItemText } from '../lib/inbox-item-text'
import { inboxAttentionText } from '../hooks/useInboxAttention'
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

  it('says why a Spec stopped in the server\'s one plain line', () => {
    expect(text(mk())).toEqual({ title: 'Add login', kindLabel: 'Spec stopped', detail: 'The Spec limit was spent' })
    expect(inboxAttentionText(mk()).body).toBe('Alpha · Add login · The Spec limit was spent')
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
    expect(inboxItemText(intent(), i18n.getFixedT('es')).kindLabel).toBe('Un Intent espera tu palabra')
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
