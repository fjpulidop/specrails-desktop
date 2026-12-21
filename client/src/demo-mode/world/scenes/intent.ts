/**
 * Scene "From an idea to an Intent": a mission where the agent has written down what the person
 * wants. Its criteria wait for the person's word, and the fresh reader left a question only they
 * can answer. Everything the visitor does to it goes through the real Spec rules.
 */
import { applyReaderPass, newIntent, proposeIntent, type SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import { demoHash } from '../spec-world'

export const INTENT_SCENE_CONVERSATION = 'demo-mission-export'
export const INTENT_SCENE_SPEC = 41

/** What the scene says, in each language Desktop speaks; the app's own labels come from its locales. */
interface IntentSceneText {
  title: string
  ask: string
  reply: string
  intent: { title: string; problem: string; outcome: string; criteria: Array<{ text: string; kind?: 'judgement' }>; constraints: string[]; outOfScope: string[] }
  readerQuestion: string
  readerAfterAnswer: string
}

const en: IntentSceneText = {
  title: 'Export customers to CSV',
  ask: 'Our support team copies the customer list by hand into spreadsheets every week. Can we let them export it?',
  reply: 'I looked at the Customers page and its filters. Before anything is built, here is the Intent as I understand it: what changes and how we will know it is done. Accept the criteria you agree with, or change them.',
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
  readerAfterAnswer: '',
}

const es: IntentSceneText = {
  title: 'Exportar clientes a CSV',
  ask: 'El equipo de soporte copia a mano la lista de clientes en hojas de cálculo cada semana. ¿Podemos dejar que la exporten?',
  reply: 'He mirado la página de Clientes y sus filtros. Antes de construir nada, este es el Intent tal como lo entiendo: qué cambia y cómo sabremos que está hecho. Acepta los criterios con los que estés de acuerdo, o cámbialos.',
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
  readerAfterAnswer: '',
}

const TEXT: Record<string, IntentSceneText> = { en, es }
export const intentSceneText = (language: string): IntentSceneText => TEXT[language] ?? en

/** The Intent as the agent presented it and the fresh reader read it: criteria waiting for the person, one question open. */
export function intentSceneRecord(language: string, now: string): SpecRecord {
  const text = intentSceneText(language)
  let record = { ...newIntent(INTENT_SCENE_SPEC, now), conversationId: INTENT_SCENE_CONVERSATION }
  record = proposeIntent(record, text.intent, 'agent', now)
  // The person already accepted the wording of the judgement criterion: theirs to judge, and agreed.
  record = applyReaderPass(record, [{ about: 'question', text: text.readerQuestion }], demoHash, now)
  return record
}

/** What the fresh reader finds when the person asks again: nothing more once the question is settled. */
export const intentSceneReader = () => []
