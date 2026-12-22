/** The words of the Companion scene in each language: a mission begun on the computer, that goes on from the phone. */
import { translated } from './text'

export interface CompanionSceneText {
  /** What the person wrote on the computer, and what the agent asked. */
  asked: string
  question: string
  /** What the person decided, as the Intent keeps it. {answer}: their words. */
  decided: string
  /** The agent, once the person has answered from the phone. */
  understood: string
  /** To anything else, in any other mission. */
  anything: string
  /** Earlier missions of the project, for what was spent. */
  talks: string[]
}

const en: CompanionSceneText = {
  asked: 'Customers should be able to repeat an earlier order with one click.',
  question: 'I looked at the orders page and the cart. One thing only you can decide: if a product now costs more than when it was ordered, do we use today\'s price or the old one?',
  decided: 'Price of a product that has changed since the order: {answer}',
  understood: 'Understood. The Intent is written, with that decision in it. Look at its criteria: when they say what you want, save it, and I can build it by myself while you are away.',
  anything: 'This is a demo, so my answers are written in advance. The rest is real: launch the chain, look at the Spec that stopped or merge the pull request, here or on the computer.',
  talks: ['Why the cart empties itself', 'Ideas for the order page', 'What changed in the last release'],
}
const es: CompanionSceneText = {
  asked: 'Los clientes tienen que poder repetir un pedido anterior con un clic.',
  question: 'He mirado la página de pedidos y el carrito. Hay una cosa que solo puedes decidir tú: si un producto cuesta ahora más que cuando se pidió, ¿usamos el precio de hoy o el de entonces?',
  decided: 'Precio de un producto que ha cambiado desde el pedido: {answer}',
  understood: 'Entendido. El Intent está escrito, con esa decisión dentro. Mira sus criterios: cuando digan lo que quieres, guárdalo, y puedo construirlo solo mientras estás fuera.',
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es de verdad: lanza la cadena, mira la Spec que se paró o fusiona la pull request, aquí o en el ordenador.',
  talks: ['Por qué se vacía el carrito', 'Ideas para la página de pedidos', 'Qué ha cambiado en la última versión'],
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, CompanionSceneText> = { en, es, ...translated('companion') }
export const companionSceneText = (language: string): CompanionSceneText => TEXT[language] ?? en
