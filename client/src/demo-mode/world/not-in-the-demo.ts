/** What the demo says where the app reaches further than a page can: the app shows it where a server would have said why. */
import { getActiveLanguage } from '../../lib/i18n'

interface Words { part: string; pages: string; terminal: string; mission: string }

const en: Words = { part: 'This part does not work in the demo.', pages: 'The demo does not open other pages.', terminal: 'This is a demo: nothing you type here runs.', mission: 'This mission is an example, so that the list looks like yours would. There is nothing more in it.' }
const WORDS: Record<string, Words> = {
  en,
  es: { part: 'Esta parte no funciona en la demo.', pages: 'La demo no abre otras páginas.', terminal: 'Esto es una demo: nada de lo que escribas aquí se ejecuta.', mission: 'Esta misión es un ejemplo, para que la lista se parezca a la tuya. No hay nada más en ella.' },
  fr: { part: 'Cette partie ne fonctionne pas dans la démo.', pages: 'La démo n’ouvre pas d’autres pages.', terminal: 'Ceci est une démo : rien de ce que vous tapez ici ne s’exécute.', mission: 'Cette mission est un exemple, pour que la liste ressemble à la vôtre. Elle ne contient rien de plus.' },
  de: { part: 'Dieser Teil funktioniert in der Demo nicht.', pages: 'Die Demo öffnet keine anderen Seiten.', terminal: 'Das hier ist eine Demo: Was du hier eingibst, wird nicht ausgeführt.', mission: 'Diese Mission ist ein Beispiel, damit die Liste so aussieht wie deine. Mehr steckt nicht darin.' },
  pt: { part: 'Esta parte não funciona na demonstração.', pages: 'A demonstração não abre outras páginas.', terminal: 'Isto é uma demonstração: nada do que escrever aqui é executado.', mission: 'Esta missão é um exemplo, para que a lista se pareça com a sua. Não tem mais nada.' },
  it: { part: 'Questa parte non funziona nella demo.', pages: 'La demo non apre altre pagine.', terminal: 'Questa è una demo: ciò che si scrive qui non viene eseguito.', mission: 'Questa missione è un esempio, perché l’elenco somigli a uno vero. Non contiene altro.' },
  zh: { part: '演示中无法使用这项功能。', pages: '演示不会打开其他页面。', terminal: '这是演示：在这里输入的命令不会执行。', mission: '这个任务只是示例，让列表看起来和你自己的一样。里面没有其他内容。' },
  ja: { part: 'デモでは、この機能は使えません。', pages: 'デモでは、ほかのページは開きません。', terminal: 'これはデモです。ここに入力したコマンドは実行されません。', mission: 'このミッションは、一覧の見え方がわかるように置いた例です。中身はこれだけです。' },
}
const words = (): Words => WORDS[getActiveLanguage()] ?? en

/** A part of the app that needs more than this page. */
export const notInTheDemo = (): string => words().part
/** A link to another page. */
export const noOtherPages = (): string => words().pages
/** A terminal: it takes what is typed, and nothing more. */
export const nothingRuns = (): string => words().terminal
/** What the agent says in a mission that a scene has only for the list. */
export const onlyAnExample = (): string => words().mission
