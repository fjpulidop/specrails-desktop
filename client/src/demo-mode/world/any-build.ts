/**
 * The build of a Spec that no scene tells how to build: one the visitor defined, or a card that is
 * there because a board has cards. Its agent reads the project and meets the criteria one by one.
 */
import { activeCriteria, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { getActiveLanguage } from '../../lib/i18n'
import type { BuildScript } from './scene'
import { railsSceneText } from './scenes/rails-text'

interface Words { look: string; looking: string; first: string; next: string; judge: string; review: string }

const en: Words = {
  look: 'See how the project does it today', looking: 'I start by reading how the project does this today, so that what I add follows it.',
  first: 'Now the criteria, one at a time: the change, and what shows that it is there.', next: 'That one is done. On to the next.',
  judge: 'Open it and look: this one is yours to judge.', review: 'The change does what the criteria say and nothing else. No finding blocks.',
}
const WORDS: Record<string, Words> = {
  en,
  es: {
    look: 'Ver cómo lo hace hoy el proyecto', looking: 'Empiezo por leer cómo hace esto hoy el proyecto, para que lo que añada siga el mismo camino.',
    first: 'Ahora los criterios, uno a uno: el cambio y lo que demuestra que está.', next: 'Ese ya está. Voy con el siguiente.',
    judge: 'Ábrelo y míralo: este te toca juzgarlo a ti.', review: 'El cambio hace lo que dicen los criterios y nada más. Ningún hallazgo bloquea.',
  },
  fr: {
    look: 'Voir comment le projet s’y prend aujourd’hui', looking: 'Je commence par lire comment le projet s’y prend aujourd’hui, pour que ce que j’ajoute suive la même voie.',
    first: 'Passons aux critères, un par un : le changement, et ce qui montre qu’il est là.', next: 'Celui-ci est fait. Au suivant.',
    judge: 'Ouvrez et regardez : ce critère, c’est à vous de le juger.', review: 'Le changement fait ce que disent les critères, et rien d’autre. Aucun constat bloquant.',
  },
  de: {
    look: 'Ansehen, wie das Projekt es heute macht', looking: 'Zuerst lese ich, wie das Projekt das heute macht, damit das Neue dazu passt.',
    first: 'Jetzt die Kriterien, eins nach dem anderen: die Änderung und das, was sie belegt.', next: 'Das ist erledigt. Weiter mit dem nächsten.',
    judge: 'Öffne es und sieh es dir an: Dieses Kriterium beurteilst du selbst.', review: 'Die Änderung tut, was die Kriterien sagen, und sonst nichts. Kein Befund blockiert.',
  },
  pt: {
    look: 'Ver como o projeto o faz hoje', looking: 'Começo por ler como o projeto faz isto hoje, para que o que acrescento siga o mesmo caminho.',
    first: 'Agora os critérios, um a um: a alteração e o que mostra que está feita.', next: 'Esse já está. Passo ao seguinte.',
    judge: 'Abra e veja: este critério cabe-lhe a si julgar.', review: 'A alteração faz o que dizem os critérios e mais nada. Nenhuma constatação bloqueia.',
  },
  it: {
    look: 'Vedere come fa oggi il progetto', looking: 'Comincio leggendo come fa oggi il progetto, così quello che aggiungo segue la stessa strada.',
    first: 'Ora i criteri, uno alla volta: la modifica e ciò che la dimostra.', next: 'Questo è fatto. Passo al successivo.',
    judge: 'Apri e guarda: questo criterio resta a tuo giudizio.', review: 'La modifica fa ciò che dicono i criteri e nient’altro. Nessun rilievo blocca.',
  },
  zh: {
    look: '看看项目现在是怎么做的', looking: '我先看看项目现在是怎么做的，这样新增的部分能和它保持一致。',
    first: '接下来逐条处理标准：先做更改，再给出能证明它的东西。', next: '这一条完成了，继续下一条。',
    judge: '打开看一看：这一条由你来判断。', review: '更改只做了标准要求的事，没有多做别的。没有阻塞性的发现。',
  },
  ja: {
    look: 'プロジェクトの今のやり方を確認', looking: 'まず、プロジェクトが今どう実装しているかを確認します。追加する部分も同じやり方に合わせるためです。',
    first: 'ここから基準を 1 つずつ満たしていきます。変更と、それを示すものを用意します。', next: 'この基準は完了です。次に進みます。',
    judge: '開いて確認してください。この基準を判断するのはあなたです。', review: '変更は基準に書かれたことだけを行い、それ以外は変えていません。ブロックする指摘はありません。',
  },
}
const words = (language: string = getActiveLanguage()): Words => WORDS[language] ?? en
/** What the review of such a build says. */
export const plainReview = (language: string): string => words(language).review

type Proof = Omit<NonNullable<BuildScript['steps'][number]['proofs']>[number], 'criterionId'>
/** How a criterion is shown to be met: a command that passes, or where the person has to look when it is theirs to judge. */
export const proofOf = ({ kind }: { kind: SpecRecord['criteria'][number]['kind'] }, [command = 'npm', ...args]: readonly string[], language?: string): Proof => kind === 'judgement' ? { kind: 'note', note: words(language).judge } : { kind: 'test', command: { command, args } }

/** A name for its branch and its files, out of its title when that has letters for one. */
const slugOf = ({ id, title }: SpecRecord): string => title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || `spec-${id}`

export function anyBuild(record: SpecRecord, repository: string, language: string = getActiveLanguage()): BuildScript {
  const { look, looking, first, next, review } = words(language), { check, readyLive, readyAlone } = railsSceneText(language)
  const slug = slugOf(record), file = `src/${slug}.ts`, test = `src/${slug}.test.ts`
  return {
    steps: [
      { content: look, says: looking, tools: [{ tool: 'Read', input: 'README.md', ms: 700 }, { tool: 'Read', input: 'src/App.tsx', ms: 900 }] },
      ...activeCriteria(record).map((criterion, index) => ({
        content: criterion.text, says: index ? next : first,
        tools: [{ tool: index ? 'Edit' : 'Write', input: file, ms: 1_200 }, { tool: index ? 'Edit' : 'Write', input: test, ms: 1_000 }],
        proofs: [{ criterionId: criterion.id, ...proofOf(criterion, ['npx', 'vitest', 'run', test], language) }],
      })),
      { content: check, tools: [{ tool: 'Bash', input: 'npx vitest run', output: 'Test Files  40 passed (40)\n     Tests  229 passed (229)', ms: 1_500 }] },
    ],
    checks: [{ command: 'npm run typecheck', repository }, { command: 'npm test', repository }],
    review: { summary: review, reviewer: 'claude' },
    ready: { live: readyLive, alone: readyAlone },
    branch: `spec/${record.id}-${slug}`,
    prUrl: `https://github.com/example/${repository}/pull/${200 + record.id}`,
  }
}
