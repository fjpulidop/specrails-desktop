/** The words of the MCP scene in each language: what the person asks a coding agent in its terminal, and what it answers. The server's own sentences come from its catalogs. */
import { translated } from './text'
import type { RailsSceneText } from './rails-text'

export interface McpSceneText {
  ask: { launch: string; idea: string; build: string; waiting: string; mergeChain: string; mergeAgain: string; mergeInvoice: string }
  no: string
  launch: {
    /** {specs}: how many. */
    started: string
    following: string
    already: string
    /** {spec}: its title. */
    delivered: string
    stopped: string
    /** {pull}: the number of the pull request. */
    done: string
  }
  idea: {
    /** What the agent asks the mission for, what the mission says before it looks, and what it answers when the Intent is written. */
    message: string; looks: string; found: string
    /** Followed by the criteria, one per line. */
    relay: string; question: string
    already: string
  }
  /** `declined`: they said no when they were asked. */
  build: { onRail: string; done: string; already: string; declined: string }
  /** {spec}, {reason} and {pull} are what the app says. */
  waiting: { stopped: string; ready: string; nothing: string }
  merge: { done: string; declined: string; notReady: string }
  anything: string
  /** The Spec the idea becomes. `shown`: how each of its criteria is, in the same order. */
  again: RailsSceneText['dates'] & { shown: string[] }
}

const en: McpSceneText = {
  ask: {
    launch: 'Launch the "Order notices" chain and tell me as each Spec is ready', idea: 'I want customers to be able to repeat an order with one click', build: 'Yes, leave it to build alone',
    waiting: 'What is waiting for me?', mergeChain: 'Merge the pull request of the chain', mergeAgain: 'Merge that pull request', mergeInvoice: 'Merge the invoice pull request',
  },
  no: 'No',
  launch: {
    started: 'It is running: {specs} Specs, one after another, on one branch. You can watch it in the rails. I will tell you as each one is ready.',
    following: 'The chain is already running. I will tell you as each Spec is ready.',
    already: 'That chain has already finished: its three Specs are in pull request #{pull}.',
    delivered: '"{spec}" is ready: every criterion has its proof and the review found nothing that blocks.',
    stopped: 'The chain has stopped and needs you. Open it in Specrails to see why.',
    done: 'The three Specs are finished, all in pull request #{pull}, and its checks pass. Shall I merge it?',
  },
  idea: {
    message: 'Customers should be able to repeat an earlier order with one click.',
    looks: 'First I will look at how orders and the cart work today.',
    found: 'The cart already knows how to add several products at once, and repeating an order can use that. The Intent is ready: there is nothing in it you have to decide.',
    relay: 'The mission looked at the code and wrote the Intent. This is how we will know it is done:',
    question: 'Shall I leave it to build alone?',
    already: 'That Intent is already written. You can see it on the board: "{spec}".',
  },
  build: {
    onRail: 'It is on a rail. The agent builds it alone, within the limits of the project. I will wait for it.',
    done: '"{spec}" is ready, in pull request #{pull}: every criterion has its proof. Shall I merge it?',
    already: 'That Spec has already been launched. You can follow it in the rails.',
    declined: 'All right, nothing is built. The Intent stays as it is.',
  },
  waiting: {
    stopped: '"{spec}" has stopped and needs you: {reason}', ready: 'Besides, "{spec}" is delivered and its checks pass: pull request #{pull} can be merged.', nothing: 'Nothing is waiting for you right now.',
  },
  merge: { done: 'Merged. What it delivered is now closed on the board.', declined: 'All right, I leave it as it is. The pull request stays open.', notReady: 'It cannot be merged yet: its checks are still running. Ask me again in a moment.' },
  anything: 'This is a demo, so my answers are written in advance. Try one of the suggestions below: what I do reaches the real app beside me.',
  again: {
    title: 'Repeat an earlier order', problem: 'Whoever orders the same every month has to look for each product again.', outcome: 'An earlier order can be repeated with one click.',
    criteria: ['Every past order has an "Order again" button that fills the cart with its products.', 'What is no longer sold is left out, and the customer is told.'],
    shown: ['A test presses it and finds the same products in the cart.', 'A test repeats an order with a product that is no longer sold and reads the notice.'],
    steps: [{ name: 'Fill the cart from an order', says: 'The cart already knows how to add several products at once. I use that.' }, { name: 'Add the "Order again" button', says: 'Now the button, in the list of orders and in each order.' }],
    review: 'Prices are today\'s, not those of the old order, and what is no longer sold is left out. No finding blocks.',
  },
}

const es: McpSceneText = {
  ask: {
    launch: 'Lanza la cadena «Avisos de pedidos» y avísame cuando cada Spec esté lista', idea: 'Quiero que los clientes puedan repetir un pedido con un clic', build: 'Sí, que se construya solo',
    waiting: '¿Qué me está esperando?', mergeChain: 'Fusiona la pull request de la cadena', mergeAgain: 'Fusiona esa pull request', mergeInvoice: 'Fusiona la pull request de la factura',
  },
  no: 'No',
  launch: {
    started: 'En marcha: {specs} Specs, una tras otra, en una sola rama. Puedes verlo en los rails. Te aviso cuando cada una esté lista.',
    following: 'La cadena ya está en marcha. Te aviso cuando cada Spec esté lista.',
    already: 'Esa cadena ya ha terminado: sus tres Specs están en la pull request #{pull}.',
    delivered: '«{spec}» está lista: cada criterio tiene su prueba y la revisión no encontró nada que bloquee.',
    stopped: 'La cadena se ha parado y te necesita. Ábrela en Specrails para ver por qué.',
    done: 'Las tres Specs están terminadas, todas en la pull request #{pull}, y sus comprobaciones pasan. ¿La fusiono?',
  },
  idea: {
    message: 'Los clientes tienen que poder repetir un pedido anterior con un clic.',
    looks: 'Primero miro cómo funcionan hoy los pedidos y el carrito.',
    found: 'El carrito ya sabe añadir varios productos a la vez, y repetir un pedido puede aprovecharlo. El Intent está listo: no tienes que decidir nada.',
    relay: 'La misión ha mirado el código y ha escrito el Intent. Así sabremos que está hecho:',
    question: '¿Dejo que se construya solo?',
    already: 'Ese Intent ya está escrito. Lo tienes en el tablero: «{spec}».',
  },
  build: {
    onRail: 'Ya está en un rail. El agente la construye solo, dentro de los límites del proyecto. Espero a que termine.',
    done: '«{spec}» está lista, en la pull request #{pull}: cada criterio tiene su prueba. ¿La fusiono?',
    already: 'Esa Spec ya se ha lanzado. Puedes seguirla en los rails.',
    declined: 'De acuerdo, no se construye nada. El Intent se queda como está.',
  },
  waiting: {
    stopped: '«{spec}» se ha parado y te necesita: {reason}', ready: 'Además, «{spec}» está entregada y sus comprobaciones pasan: la pull request #{pull} se puede fusionar.', nothing: 'Ahora mismo no hay nada que te espere.',
  },
  merge: { done: 'Fusionada. Lo que entregó ya está cerrado en el tablero.', declined: 'De acuerdo, lo dejo como está. La pull request sigue abierta.', notReady: 'Todavía no se puede fusionar: sus comprobaciones siguen en marcha. Pídemelo de nuevo en un momento.' },
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Prueba una de las sugerencias de abajo: lo que hago llega a la app real que tienes al lado.',
  again: {
    title: 'Repetir un pedido anterior', problem: 'Quien pide lo mismo cada mes tiene que volver a buscar cada producto.', outcome: 'Un pedido anterior se puede repetir con un clic.',
    criteria: ['Cada pedido anterior tiene un botón «Pedir de nuevo» que llena el carrito con sus productos.', 'Lo que ya no se vende se queda fuera, y se avisa al cliente.'],
    shown: ['Una prueba lo pulsa y encuentra los mismos productos en el carrito.', 'Una prueba repite un pedido con un producto que ya no se vende y lee el aviso.'],
    steps: [{ name: 'Llenar el carrito desde un pedido', says: 'El carrito ya sabe añadir varios productos a la vez. Lo aprovecho.' }, { name: 'Añadir el botón «Pedir de nuevo»', says: 'Ahora el botón, en la lista de pedidos y en cada pedido.' }],
    review: 'Los precios son los de hoy, no los del pedido antiguo, y lo que ya no se vende se queda fuera. Ningún hallazgo bloquea.',
  },
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, McpSceneText> = { en, es, ...translated('mcp') }
export const mcpSceneText = (language: string): McpSceneText => TEXT[language] ?? en
