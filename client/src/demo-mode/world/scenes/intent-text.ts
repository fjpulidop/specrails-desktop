/** The words of the Intent scene in each language: what the person, the agent and the reader say. The app's own labels come from its locales. */
import { translated } from './text'

export interface IntentSceneText {
  title: string
  ask: string
  reply: string
  intent: { title: string; problem: string; outcome: string; criteria: Array<{ text: string; kind?: 'judgement' }>; constraints: string[]; outOfScope: string[] }
  readerQuestion: string
  build: {
    look: string; button: string; file: string; check: string
    lookSays: string; buttonSays: string; fileSays: string
    judgementNote: string
    reviewSummary: string
    readyLive: string; readyAlone: string
  }
  /** Once delivered: a change the person asks for, and a conflict with what others merged. */
  later: { correctionSays: string; correctionReady: string; conflictSays: string; conflictReady: string }
  anything: string
  /** Other missions of the project, for the list beside the conversation. */
  others: string[]
}

const en: IntentSceneText = {
  title: 'Export customers to CSV',
  ask: 'Our support team copies the customer list by hand into spreadsheets every week. Can we let them export it?',
  reply: 'I looked at the Customers page and its filters. Before anything is built, here is the Intent as I understand it: what changes, and how we will know it is done.\n\nAccept the criteria you agree with, or change them. The fresh reader left one question that only you can answer.',
  intent: {
    title: 'Export customers to CSV',
    problem: 'Support copies the customer list by hand into spreadsheets every week, and mistakes slip in.',
    outcome: 'From the Customers page, the list can be downloaded as a CSV file with the same rows and filters as on screen.',
    criteria: [
      { text: 'The Customers page has an "Export CSV" button next to the filters.' },
      { text: 'The file has one row per customer shown, with the visible columns, respecting the active filters.' },
      { text: 'The button sits naturally with the rest of the toolbar.', kind: 'judgement' },
    ],
    constraints: ['No new dependency.'],
    outOfScope: ['Excel format.'],
  },
  readerQuestion: 'Which separator should the file use: comma or semicolon? Spreadsheets in some regions expect semicolons.',
  build: {
    look: 'Read the Customers page and its filters', button: 'Add the "Export CSV" button', file: 'Write the file from the rows on screen', check: 'Run the tests and look at the result',
    lookSays: 'I start by reading how the page filters its rows, so the file uses exactly the same list.',
    buttonSays: 'The filters already keep the visible rows in one place. The button can read from there.',
    fileSays: 'Now the file itself: one row per customer shown, with quotes where a value needs them.',
    judgementNote: 'Open Customers and look at the toolbar: the button uses the same size and style as the filters beside it.',
    reviewSummary: 'The export reads the same filtered rows as the table. Quotes and separators inside values are covered by tests.',
    readyLive: 'It is ready: every criterion has its proof, the checks pass and the review found nothing that blocks. One criterion is yours to judge: how the button looks in the toolbar. When you agree, deliver it.',
    readyAlone: 'Every criterion has its proof, the checks pass and the review found nothing that blocks. I deliver it now.',
  },
  later: {
    correctionSays: 'The export already has everything it needs: only the name of the file changes.',
    correctionReady: 'It is done and the tests pass. This is newer than what went out: deliver again and it goes to the same pull request.',
    conflictSays: 'Someone else changed the same toolbar in main. I bring it into the branch and keep both changes.',
    conflictReady: 'The conflict is resolved: both buttons are in the toolbar and the tests pass. It is delivered again, in the same pull request.',
  },
  anything: 'This is a demo, so my answers are written in advance. The rest is real: open the Intent, right above where you write, accept or change a criterion, answer the reader, save the Spec and have it built.',
  others: ['Faster search on the orders page', 'Dark theme for the public site'],
}

const es: IntentSceneText = {
  title: 'Exportar clientes a CSV',
  ask: 'El equipo de soporte copia a mano la lista de clientes en hojas de cálculo cada semana. ¿Podemos dejar que la exporten?',
  reply: 'He mirado la página de Clientes y sus filtros. Antes de construir nada, este es el Intent tal como lo entiendo: qué cambia y cómo sabremos que está hecho.\n\nAcepta los criterios con los que estés de acuerdo, o cámbialos. El lector nuevo ha dejado una pregunta que solo puedes responder tú.',
  intent: {
    title: 'Exportar clientes a CSV',
    problem: 'Soporte copia a mano la lista de clientes en hojas de cálculo cada semana, y se cuelan errores.',
    outcome: 'Desde la página de Clientes, la lista se puede descargar como un archivo CSV con las mismas filas y filtros que en pantalla.',
    criteria: [
      { text: 'La página de Clientes tiene un botón «Exportar CSV» junto a los filtros.' },
      { text: 'El archivo tiene una fila por cliente mostrado, con las columnas visibles, respetando los filtros activos.' },
      { text: 'El botón encaja con naturalidad en el resto de la barra.', kind: 'judgement' },
    ],
    constraints: ['Ninguna dependencia nueva.'],
    outOfScope: ['Formato Excel.'],
  },
  readerQuestion: '¿Qué separador debe usar el archivo: coma o punto y coma? Las hojas de cálculo de algunas regiones esperan punto y coma.',
  build: {
    look: 'Leer la página de Clientes y sus filtros', button: 'Añadir el botón «Exportar CSV»', file: 'Escribir el archivo con las filas en pantalla', check: 'Pasar las pruebas y mirar el resultado',
    lookSays: 'Empiezo por leer cómo filtra la página sus filas, para que el archivo use exactamente la misma lista.',
    buttonSays: 'Los filtros ya guardan las filas visibles en un solo sitio. El botón puede leer de ahí.',
    fileSays: 'Ahora, el archivo: una fila por cliente mostrado, con comillas donde un valor las necesite.',
    judgementNote: 'Abre Clientes y mira la barra: el botón usa el mismo tamaño y estilo que los filtros que tiene al lado.',
    reviewSummary: 'La exportación lee las mismas filas filtradas que la tabla. Las comillas y los separadores dentro de los valores están cubiertos por pruebas.',
    readyLive: 'Está listo: cada criterio tiene su prueba, las comprobaciones pasan y la revisión no encontró nada que bloquee. Un criterio te toca juzgarlo a ti: cómo queda el botón en la barra. Cuando estés de acuerdo, entrégalo.',
    readyAlone: 'Cada criterio tiene su prueba, las comprobaciones pasan y la revisión no encontró nada que bloquee. Lo entrego ahora.',
  },
  later: {
    correctionSays: 'La exportación ya tiene todo lo que necesita: solo cambia el nombre del archivo.',
    correctionReady: 'Hecho, y las pruebas pasan. Esto es más nuevo que lo que salió: entrega de nuevo y va a la misma pull request.',
    conflictSays: 'Alguien ha cambiado la misma barra en main. Lo traigo a la rama y conservo los dos cambios.',
    conflictReady: 'El conflicto está resuelto: los dos botones están en la barra y las pruebas pasan. Está entregado de nuevo, en la misma pull request.',
  },
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: abre el Intent, justo encima de donde escribes, acepta o cambia un criterio, responde al lector, guarda la Spec y haz que se construya.',
  others: ['Búsqueda más rápida en la página de pedidos', 'Tema oscuro para el sitio público'],
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, IntentSceneText> = { en, es, ...translated('intent') }
export const intentSceneText = (language: string): IntentSceneText => TEXT[language] ?? en
