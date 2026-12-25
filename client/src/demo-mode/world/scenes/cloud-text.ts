/** The words of the Cloud scene in each language: what the person calls their computers and their phone, and what was begun on the other one. */
import type { CloudSeed } from '../cloud-world'
import type { RailsSceneText } from './rails-text'
import { translated } from './text'

type BuiltText = RailsSceneText['dates']
type StepText = BuiltText['steps'][number]

export interface CloudSceneText {
  /** This computer, the other one, the phone, and the profile that has the shop. */
  office: string
  laptop: string
  phone: string
  profile: string
  /** "Repeat an earlier order" is the Spec of the MCP scene, and its mission begins as in the Companion scene: what the person answered there, and the two steps that it has besides. */
  price: string
  unsold: StepText
  told: StepText
  /** Built on the other computer with the person there, until its agent had something to ask. The step that comes after is the second one. */
  returns: BuiltText & {
    /** What the person asked for, and what the agent wrote back once the Intent was written. */
    asked: string
    written: string
    question: string
    options: [string, string]
    /** As the Spec keeps it, and why. {answer}: the person's words. */
    decided: string
    reason: string
    /** The agent, once it knows. */
    heard: string
    /** When nobody answers it takes the first of the options: why, and what it says. */
    unsaid: { reason: string; says: string }
  }
  /** The agent of a Spec that is stopped. */
  stopped: string
  anything: string
  /** What the demo says to what needs an account, a recovery code, or the project twice on this computer. */
  own: CloudSeed['own']
}

const en: CloudSceneText = {
  office: 'Office computer', laptop: 'Ana\'s laptop', phone: 'Ana\'s phone', profile: 'Shop',
  price: 'Today\'s price.',
  unsold: { name: 'Leave out what is no longer sold', says: 'Some products of old orders are gone. The cart takes the others and remembers which ones are missing.' },
  told: { name: 'Tell the customer what is missing', says: 'A line above the cart says what was left out, so that nobody finds out when paying.' },
  returns: {
    title: 'Return products from an order', problem: 'Whoever wants to return something has to write to support and wait for an answer.', outcome: 'A customer asks for a return from the order itself, and sees how it is going.',
    criteria: ['In a delivered order, the customer chooses which products to return, and why.', 'The order says whether the return is asked for, received or refunded.'],
    steps: [
      { name: 'Store the returns', says: 'I start with the data: each return belongs to an order and says which products come back, and why.' },
      { name: 'Ask for the return from the order', says: 'Now the form, in each delivered order, with who pays for the shipping in plain sight.' },
      { name: 'Show how the return is going', says: 'The order already shows where the parcel is. The return is told in the same place.' },
    ],
    review: 'A product can be returned only once, and only from a delivered order. No finding blocks.',
    asked: 'Customers should be able to ask for a return from the order, without writing to support.',
    written: 'I looked at the orders page and at how refunds are made today. The Intent is written: the customer says what they return and why, and sees in the order how it is going. When it says what you want, save it and we build it together.',
    question: 'The returns are stored. Before I make the form I need one thing from you, because it has to be written there: who pays for sending a product back?',
    options: ['The customer pays', 'The shop pays'],
    decided: 'Shipping of a return: {answer}', reason: 'The customer has to read it before asking for the return.',
    heard: 'It is written in the Spec. It will be in the form, before the button.',
    unsaid: { reason: 'Nobody had said it, and it is what the terms of the shop say today.', says: 'Nobody has told me who pays for the shipping, so I take what the terms of the shop say today: the customer pays. It is written in the Spec.' },
  },
  stopped: 'This Spec is stopped, so I am not changing anything. Start it when you want and I get on with it, with everything we have said.',
  anything: 'This is a demo, so my answers are written in advance. The rest is real: watch what the other computer builds, go on here with one of its missions, or launch a Spec and choose which computer builds it.',
  own: {
    account: 'This is a demo: there is no session to sign out of and no account to delete.',
    code: 'This is a demo: with no account behind it, there is no recovery code to show.',
    copy: 'This is a demo, and the project is already on this computer. Choose “Use a project” and it is in the cloud again.',
  },
}

const es: CloudSceneText = {
  office: 'Ordenador de la oficina', laptop: 'Portátil de Ana', phone: 'Teléfono de Ana', profile: 'Tienda',
  price: 'El de hoy.',
  unsold: { name: 'Dejar fuera lo que ya no se vende', says: 'Hay productos de pedidos antiguos que ya no existen. El carrito se queda con los demás y recuerda cuáles faltan.' },
  told: { name: 'Avisar al cliente de lo que falta', says: 'Una línea encima del carrito dice qué se ha quedado fuera, para que nadie lo descubra al pagar.' },
  returns: {
    title: 'Devolver productos de un pedido', problem: 'Quien quiere devolver algo tiene que escribir a soporte y esperar respuesta.', outcome: 'El cliente pide la devolución desde el propio pedido y ve cómo va.',
    criteria: ['En un pedido entregado, el cliente elige qué productos devuelve y por qué.', 'El pedido dice si la devolución está pedida, recibida o reembolsada.'],
    steps: [
      { name: 'Guardar las devoluciones', says: 'Empiezo por los datos: cada devolución es de un pedido y dice qué productos vuelven y por qué.' },
      { name: 'Pedir la devolución desde el pedido', says: 'Ahora el formulario, en cada pedido entregado, con quién paga el envío bien a la vista.' },
      { name: 'Enseñar cómo va la devolución', says: 'El pedido ya dice dónde está el paquete. La devolución se cuenta en el mismo sitio.' },
    ],
    review: 'Un producto solo se puede devolver una vez, y solo desde un pedido entregado. Ningún hallazgo bloquea.',
    asked: 'Los clientes tienen que poder pedir una devolución desde el pedido, sin escribir a soporte.',
    written: 'He mirado la página de pedidos y cómo se hacen hoy los reembolsos. El Intent está escrito: el cliente dice qué devuelve y por qué, y ve en el pedido cómo va. Cuando diga lo que quieres, guárdalo y lo construimos juntos.',
    question: 'Las devoluciones ya se guardan. Antes de hacer el formulario necesito que me digas una cosa, porque tiene que salir en él: ¿quién paga el envío de lo que se devuelve?',
    options: ['Lo paga el cliente', 'Lo paga la tienda'],
    decided: 'Envío de una devolución: {answer}', reason: 'El cliente tiene que leerlo antes de pedir la devolución.',
    heard: 'Queda escrito en la Spec. Irá en el formulario, antes del botón.',
    unsaid: { reason: 'Nadie lo había dicho, y es lo que dicen hoy las condiciones de la tienda.', says: 'Nadie me ha dicho quién paga el envío, así que me quedo con lo que dicen hoy las condiciones de la tienda: lo paga el cliente. Está escrito en la Spec.' },
  },
  stopped: 'Esta Spec está parada, así que no estoy tocando nada. Ponla en marcha cuando quieras y sigo con ella, con todo lo que hemos hablado.',
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: mira cómo avanza lo que construye el otro ordenador, sigue aquí con una de sus misiones o lanza una Spec y elige qué ordenador la construye.',
  own: {
    account: 'Esto es una demo: no hay sesión que cerrar ni cuenta que borrar.',
    code: 'Esto es una demo: como no hay ninguna cuenta detrás, tampoco hay un código de recuperación que enseñar.',
    copy: 'Esto es una demo y el proyecto ya está en este ordenador. Elige «Usar un proyecto» y vuelve a estar en la nube.',
  },
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, CloudSceneText> = { en, es, ...translated('cloud') }
export const cloudSceneText = (language: string): CloudSceneText => TEXT[language] ?? en
