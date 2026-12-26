/**
 * What a notice says on a phone, in its 8 languages. The computer writes it when it sends it, and the phone shows the same words as an
 * example before anybody chooses.
 *
 * It is read on a locked screen. Without names it says nothing of which project, Spec, mission, chain or computer it is about, nor what
 * kind of question waits. It says what happened and never "answer it": that computer may not take orders from this phone.
 *
 * It runs in a browser too: nothing of Node here.
 */
/** `ended`: a delivery that nobody looks after any more, with its checks failing. `ended_limit`: with them still running, or with nothing known of them. `ready_chain`: a whole chain. `several`: too many at once for one each. `removed`: a computer that is not in the account any more. */
export const NOTICE_KINDS = ['waits_change', 'waits_card', 'waits_delivery', 'waits_you', 'answers', 'stopped', 'ended', 'ended_limit', 'ready', 'ready_chain', 'several', 'removed', 'test'] as const
export type NoticeKind = typeof NOTICE_KINDS[number]

type Whole = 'waits' | Exclude<NoticeKind, `waits_${string}`>
/** What waits has one text for all of it without names, and a title of its own for each kind with them. */
type Key = `${Whole}.${'title' | 'body'}` | `${Extract<NoticeKind, `waits_${string}`>}.title`
const TEXTS = {
  en: {
    'waits.title': 'An agent is waiting for you', 'waits.body': 'Open Companion to see what it needs.',
    'answers.title': 'Your agent has answered', 'answers.body': 'Open Companion to read it.',
    'stopped.title': 'A Spec has stopped', 'stopped.body': 'Open Companion to see why.',
    'ended.title': 'A Spec ended without passing its checks', 'ended.body': 'Open Companion to see it.',
    'ended_limit.title': 'A Spec reached its limit after delivering', 'ended_limit.body': 'Open Companion to see it.',
    'ready.title': 'A Spec is ready', 'ready.body': 'Open Companion to see it.',
    'ready_chain.title': 'A chain is ready', 'ready_chain.body': 'Open Companion to see it.',
    'waits_change.title': 'An agent wants to change a criterion',
    'waits_card.title': 'An agent is waiting for your choice',
    'waits_delivery.title': 'A delivery needs your word',
    'waits_you.title': 'A Spec needs something only you can do',
    'several.title': '{count} updates from your agents', 'several.body': 'Open Companion to see them.',
    'removed.title': 'A computer was removed', 'removed.body': 'Open Companion to finish removing it.',
    'test.title': 'Notices work', 'test.body': 'This is the test you asked for.',
  },
  es: {
    'waits.title': 'Un agente te espera', 'waits.body': 'Abre Companion para ver qué necesita.',
    'answers.title': 'Tu agente te ha contestado', 'answers.body': 'Abre Companion para leerlo.',
    'stopped.title': 'Una Spec se ha parado', 'stopped.body': 'Abre Companion para ver por qué.',
    'ended.title': 'Una Spec ha terminado sin pasar sus comprobaciones', 'ended.body': 'Abre Companion para verla.',
    'ended_limit.title': 'Una Spec ha agotado su límite después de entregar', 'ended_limit.body': 'Abre Companion para verla.',
    'ready.title': 'Una Spec está lista', 'ready.body': 'Abre Companion para verla.',
    'ready_chain.title': 'Una cadena está lista', 'ready_chain.body': 'Abre Companion para verla.',
    'waits_change.title': 'Un agente quiere cambiar un criterio',
    'waits_card.title': 'Un agente espera a que elijas',
    'waits_delivery.title': 'Una entrega necesita tu visto bueno',
    'waits_you.title': 'Una Spec necesita algo que solo puedes hacer tú',
    'several.title': '{count} novedades de tus agentes', 'several.body': 'Abre Companion para verlas.',
    'removed.title': 'Se ha quitado un ordenador', 'removed.body': 'Abre Companion para terminar de quitarlo.',
    'test.title': 'Los avisos funcionan', 'test.body': 'Esta es la prueba que has pedido.',
  },
  fr: {
    'waits.title': 'Un agent vous attend', 'waits.body': 'Ouvrez Companion pour voir ce dont il a besoin.',
    'answers.title': 'Votre agent vous a répondu', 'answers.body': 'Ouvrez Companion pour lire sa réponse.',
    'stopped.title': 'Une Spec s’est arrêtée', 'stopped.body': 'Ouvrez Companion pour voir pourquoi.',
    'ended.title': 'Une Spec s’est terminée sans que ses vérifications passent', 'ended.body': 'Ouvrez Companion pour la voir.',
    'ended_limit.title': 'Une Spec a épuisé sa limite après la livraison', 'ended_limit.body': 'Ouvrez Companion pour la voir.',
    'ready.title': 'Une Spec est prête', 'ready.body': 'Ouvrez Companion pour la voir.',
    'ready_chain.title': 'Une chaîne est prête', 'ready_chain.body': 'Ouvrez Companion pour la voir.',
    'waits_change.title': 'Un agent veut modifier un critère',
    'waits_card.title': 'Un agent attend votre choix',
    'waits_delivery.title': 'Une livraison attend votre accord',
    'waits_you.title': 'Une Spec a besoin de quelque chose que vous seul pouvez faire',
    'several.title': '{count} nouveautés de vos agents', 'several.body': 'Ouvrez Companion pour les voir.',
    'removed.title': 'Un ordinateur a été retiré', 'removed.body': 'Ouvrez Companion pour finir de le retirer.',
    'test.title': 'Les notifications fonctionnent', 'test.body': 'Voici le test que vous avez demandé.',
  },
  de: {
    'waits.title': 'Ein Agent wartet auf dich', 'waits.body': 'Öffne Companion, um zu sehen, was er braucht.',
    'answers.title': 'Dein Agent hat dir geantwortet', 'answers.body': 'Öffne Companion, um die Antwort zu lesen.',
    'stopped.title': 'Eine Spec wurde gestoppt', 'stopped.body': 'Öffne Companion, um zu sehen, warum.',
    'ended.title': 'Eine Spec endete, ohne ihre Prüfungen zu bestehen', 'ended.body': 'Öffne Companion, um sie anzusehen.',
    'ended_limit.title': 'Eine Spec hat nach der Lieferung ihr Limit aufgebraucht', 'ended_limit.body': 'Öffne Companion, um sie anzusehen.',
    'ready.title': 'Eine Spec ist bereit', 'ready.body': 'Öffne Companion, um sie anzusehen.',
    'ready_chain.title': 'Eine Kette ist bereit', 'ready_chain.body': 'Öffne Companion, um sie anzusehen.',
    'waits_change.title': 'Ein Agent möchte ein Kriterium ändern',
    'waits_card.title': 'Ein Agent wartet auf deine Auswahl',
    'waits_delivery.title': 'Eine Lieferung wartet auf deine Freigabe',
    'waits_you.title': 'Eine Spec braucht etwas, das nur du tun kannst',
    'several.title': '{count} Neuigkeiten von deinen Agenten', 'several.body': 'Öffne Companion, um sie anzusehen.',
    'removed.title': 'Ein Computer wurde entfernt', 'removed.body': 'Öffne Companion, um das Entfernen abzuschließen.',
    'test.title': 'Die Benachrichtigungen funktionieren', 'test.body': 'Das ist der Test, um den du gebeten hast.',
  },
  pt: {
    'waits.title': 'Um agente está à sua espera', 'waits.body': 'Abra o Companion para ver do que ele precisa.',
    'answers.title': 'O seu agente respondeu-lhe', 'answers.body': 'Abra o Companion para ler a resposta.',
    'stopped.title': 'Uma Spec parou', 'stopped.body': 'Abra o Companion para ver porquê.',
    'ended.title': 'Uma Spec terminou sem passar nas suas verificações', 'ended.body': 'Abra o Companion para a ver.',
    'ended_limit.title': 'Uma Spec esgotou o seu limite depois da entrega', 'ended_limit.body': 'Abra o Companion para a ver.',
    'ready.title': 'Uma Spec está pronta', 'ready.body': 'Abra o Companion para a ver.',
    'ready_chain.title': 'Uma cadeia está pronta', 'ready_chain.body': 'Abra o Companion para a ver.',
    'waits_change.title': 'Um agente quer alterar um critério',
    'waits_card.title': 'Um agente aguarda a sua escolha',
    'waits_delivery.title': 'Uma entrega aguarda a sua aprovação',
    'waits_you.title': 'Uma Spec precisa de algo que só você pode fazer',
    'several.title': '{count} novidades dos seus agentes', 'several.body': 'Abra o Companion para as ver.',
    'removed.title': 'Um computador foi retirado', 'removed.body': 'Abra o Companion para acabar de o retirar.',
    'test.title': 'As notificações funcionam', 'test.body': 'Este é o teste que pediu.',
  },
  it: {
    'waits.title': 'Un agente ti aspetta', 'waits.body': 'Apri Companion per vedere di cosa ha bisogno.',
    'answers.title': 'Il tuo agente ti ha risposto', 'answers.body': 'Apri Companion per leggere la risposta.',
    'stopped.title': 'Una Spec si è fermata', 'stopped.body': 'Apri Companion per vedere perché.',
    'ended.title': 'Una Spec è terminata senza superare i suoi controlli', 'ended.body': 'Apri Companion per vederla.',
    'ended_limit.title': 'Una Spec ha esaurito il suo limite dopo la consegna', 'ended_limit.body': 'Apri Companion per vederla.',
    'ready.title': 'Una Spec è pronta', 'ready.body': 'Apri Companion per vederla.',
    'ready_chain.title': 'Una catena è pronta', 'ready_chain.body': 'Apri Companion per vederla.',
    'waits_change.title': 'Un agente vuole modificare un criterio',
    'waits_card.title': 'Un agente aspetta la tua scelta',
    'waits_delivery.title': 'Una consegna aspetta il tuo via libera',
    'waits_you.title': 'Una Spec ha bisogno di qualcosa che puoi fare solo tu',
    'several.title': '{count} novità dai tuoi agenti', 'several.body': 'Apri Companion per vederle.',
    'removed.title': 'Un computer è stato rimosso', 'removed.body': 'Apri Companion per finire di rimuoverlo.',
    'test.title': 'Le notifiche funzionano', 'test.body': 'Questa è la prova che hai chiesto.',
  },
  zh: {
    'waits.title': '有代理在等你', 'waits.body': '打开 Companion 查看它需要什么。',
    'answers.title': '你的代理已回复', 'answers.body': '打开 Companion 查看回复。',
    'stopped.title': '有一个 Spec 已停止', 'stopped.body': '打开 Companion 查看原因。',
    'ended.title': '有一个 Spec 已结束，但未通过检查', 'ended.body': '打开 Companion 查看。',
    'ended_limit.title': '有一个 Spec 在交付后用完了上限', 'ended_limit.body': '打开 Companion 查看。',
    'ready.title': '有一个 Spec 已就绪', 'ready.body': '打开 Companion 查看。',
    'ready_chain.title': '有一条链已就绪', 'ready_chain.body': '打开 Companion 查看。',
    'waits_change.title': '有代理想修改一条标准',
    'waits_card.title': '有代理在等你选择',
    'waits_delivery.title': '有一项交付在等你确认',
    'waits_you.title': '有一个 Spec 需要你亲自处理',
    'several.title': '你的代理有 {count} 条新动态', 'several.body': '打开 Companion 查看。',
    'removed.title': '一台电脑已被移除', 'removed.body': '打开 Companion 完成移除。',
    'test.title': '通知功能正常', 'test.body': '这是你请求的测试通知。',
  },
  ja: {
    'waits.title': 'エージェントがあなたを待っています', 'waits.body': 'Companion を開いて、何が必要かを確認してください。',
    'answers.title': 'エージェントから返信がありました', 'answers.body': 'Companion を開いて返信を読んでください。',
    'stopped.title': 'Spec が停止しました', 'stopped.body': 'Companion を開いて理由を確認してください。',
    'ended.title': 'Spec がチェックに通らないまま終了しました', 'ended.body': 'Companion を開いて確認してください。',
    'ended_limit.title': 'Spec が納品後に上限を使い切りました', 'ended_limit.body': 'Companion を開いて確認してください。',
    'ready.title': 'Spec の準備ができました', 'ready.body': 'Companion を開いて確認してください。',
    'ready_chain.title': 'チェーンの準備ができました', 'ready_chain.body': 'Companion を開いて確認してください。',
    'waits_change.title': 'エージェントが基準の変更を求めています',
    'waits_card.title': 'エージェントがあなたの選択を待っています',
    'waits_delivery.title': '納品があなたの承認を待っています',
    'waits_you.title': 'Spec があなたにしかできない対応を待っています',
    'several.title': 'エージェントから {count} 件の新着があります', 'several.body': 'Companion を開いて確認してください。',
    'removed.title': 'コンピューターが外されました', 'removed.body': 'Companion を開いて、外す操作を完了してください。',
    'test.title': '通知は正常に届いています', 'test.body': 'リクエストされたテスト通知です。',
  },
} satisfies Record<string, Record<Key, string>>
export type NoticeLang = keyof typeof TEXTS
export const NOTICE_LANGS = Object.keys(TEXTS) as NoticeLang[]
/** One that is not among them is read in English. */
export const noticeLang = (said: string): NoticeLang => Object.hasOwn(TEXTS, said) ? said as NoticeLang : 'en'

/** Something with a name, for the example of a notice that says them. */
const EXAMPLE: Record<NoticeLang, { project: string; title: string }> = {
  en: { project: 'Shop', title: 'Export the orders to CSV' }, es: { project: 'Tienda', title: 'Exportar los pedidos a CSV' },
  fr: { project: 'Boutique', title: 'Exporter les commandes en CSV' }, de: { project: 'Shop', title: 'Bestellungen als CSV exportieren' },
  pt: { project: 'Loja', title: 'Exportar as encomendas para CSV' }, it: { project: 'Negozio', title: 'Esportare gli ordini in CSV' },
  zh: { project: '商店', title: '将订单导出为 CSV' }, ja: { project: 'ショップ', title: '注文を CSV に書き出す' },
}

/** In code points, `…` among them: 240 bytes at most. */
const LONGEST_NAME = 60
/** `\p{C}`: what controls, turns the text around or joins, and half a character. Then what Unicode says that is not seen, and the blank of Braille, which it takes for a drawing. */
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu
/** More accents than any language puts over one letter (five, in Burmese) cover the lines around, and the ones at the beginning are over nothing. */
const TOWERS = /(\p{M}{6})\p{M}+/gu, OVER_NOTHING = /^[ \p{M}]+/u
/** A name as it goes in a notice: one line, and nothing that is not seen, so that it cannot pass for another one nor break the notice. */
function nameIn(text: string): string {
  const shown = [...text.replace(/\s+/g, ' ').replace(UNSEEN, '').replace(TOWERS, '$1').replace(/ {2,}/g, ' ').replace(OVER_NOTHING, '').trimEnd()]
  return shown.length > LONGEST_NAME ? `${shown.slice(0, LONGEST_NAME - 1).join('').trimEnd()}…` : shown.join('')
}

export interface NoticeWords { title: string; body: string }
/** `title`: of the Spec or the mission, or the name of the chain. `count`: how many there are, of `several`. */
export interface NoticeAbout { lang: NoticeLang; names: boolean; project?: string; title?: string; count?: number }
/** With names, the title says what waits and the body where. The last three are about nothing that has one: they say the same either way. */
export function noticeWords(kind: NoticeKind, { lang, names, project = '', title = '', count = 0 }: NoticeAbout): NoticeWords {
  const said: Record<Key, string> = TEXTS[lang], whole = (kind.startsWith('waits_') ? 'waits' : kind) as Whole
  const where = names && !['several', 'removed', 'test'].includes(kind) ? [project, title].map(nameIn).filter(Boolean).join(' · ') : ''
  return where ? { title: said[`${kind}.title`], body: where } : { title: said[`${whole}.title`].replace('{count}', String(count)), body: said[`${whole}.body`] }
}
/** The same notice in both ways, for whoever chooses. */
export const noticeExamples = (lang: NoticeLang): { plain: NoticeWords; named: NoticeWords } =>
  ({ plain: noticeWords('waits_change', { lang, names: false }), named: noticeWords('waits_change', { lang, names: true, ...EXAMPLE[lang] }) })
