/** The words of the Rails scene in each language: its Specs, what the agent says while it builds them, and the chain's name. */
import { translated } from './text'

interface SpecText {
  title: string
  problem: string
  outcome: string
  criteria: string[]
}
interface BuiltText extends SpecText {
  /** The steps of the agent's plan (the last one, running the tests, is common to all), and what it says at each. */
  steps: Array<{ name: string; says: string }>
  review: string
}
export interface RailsSceneText {
  chain: string
  /** The three Specs of the chain, in order. */
  preferences: BuiltText
  message: BuiltText
  sending: BuiltText
  /** Saved, by itself. */
  dates: BuiltText
  /** Stopped, waiting for the person. */
  payments: BuiltText & { stop: string; stopped: string }
  /** Delivered: its pull request can be merged. */
  invoice: SpecText & { review: string }
  /** Closed before. */
  done: string[]
  doneOutcome: string
  doneCriterion: string
  check: string
  readyLive: string
  readyAlone: string
  anything: string
}

const en: RailsSceneText = {
  chain: 'Order notices',
  preferences: {
    title: 'Choose which notices to receive', problem: 'Every customer gets every email, and many end up in spam.', outcome: 'Each customer chooses in their account which order notices they receive.',
    criteria: ['The account page has a "Notices" section with one switch per kind of notice.', 'What the customer chooses is kept and is the same on every device.'],
    steps: [{ name: 'Store the preferences', says: 'I start with the data: one row per customer, with every notice on by default.' }, { name: 'Add the "Notices" section', says: 'The account page already has sections with switches. I follow the same pattern.' }],
    review: 'The preferences are saved per customer and read back on every page. No finding blocks.',
  },
  message: {
    title: 'Email with the order status', problem: 'The emails say that something changed, but not what.', outcome: 'The email says the order number, its new status and what comes next.',
    criteria: ['The email shows the order number, its status and the delivery date.', 'It reads well in plain text, without images.'],
    steps: [{ name: 'Write the message', says: 'The Spec before this one left the preferences in place. Now, the message itself.' }, { name: 'Add the plain text version', says: 'Some mail apps show no images, so the plain text says the same.' }],
    review: 'Both versions say the same and values are escaped. No finding blocks.',
  },
  sending: {
    title: 'Send the notice when an order changes', problem: 'Someone in support writes to customers by hand.', outcome: 'When an order changes its status, the customer who asked for it gets the email within a minute.',
    criteria: ['A status change sends one email, and only one.', 'Nobody gets a notice they switched off.', 'If the mail service fails, it is tried again.'],
    steps: [{ name: 'Send when the status changes', says: 'Everything is on this same branch: the preferences and the message. What is left is joining them.' }, { name: 'Try again when it fails', says: 'A failed email goes back to the queue, with a longer wait each time.' }],
    review: 'Sending twice is ruled out by a key per order and status. No finding blocks.',
  },
  dates: {
    title: 'Filter orders by date', problem: 'Finding last month\'s orders means scrolling page after page.', outcome: 'The orders page can be narrowed to a range of dates.',
    criteria: ['The orders page has a date range beside the other filters.', 'The address keeps the range, so the view can be shared.'],
    steps: [{ name: 'Filter by range on the server', says: 'The orders already have an index by date, so the filter is cheap.' }, { name: 'Add the date range to the filters', says: 'Now the control, beside the filters that are already there.' }],
    review: 'The range includes both ends and respects the customer\'s time zone. No finding blocks.',
  },
  payments: {
    title: 'Try card payments', problem: 'Payments can only be tried with real cards.', outcome: 'In the test environment, a payment can be made with a test card.',
    criteria: ['A test card pays an order in the test environment.', 'Test mode is never active in production.'],
    steps: [{ name: 'Connect the test mode', says: 'The test key is there now. I go on from where I stopped.' }, { name: 'Close it in production', says: 'In production the test mode is refused before anything is read.' }],
    review: 'The test mode cannot be switched on in production. No finding blocks.',
    stop: 'The test key of the payment service is missing. Only you can create it: add it to .env.test as PAYMENTS_TEST_KEY.',
    stopped: 'The connection is written, but the payment service needs a test key that only the owner of the account can create. I stop here and leave the work on its branch.',
  },
  invoice: {
    title: 'Download the invoice as PDF', problem: 'Customers ask support for their invoices by email.', outcome: 'Every paid order has a button that downloads its invoice as PDF.',
    criteria: ['Every paid order shows a "Download invoice" button.', 'The PDF has the company\'s details, the lines and the taxes.'],
    review: 'The totals match the order in every case tested. No finding blocks.',
  },
  done: ['Search orders by customer', 'Keep the session open for a week', 'Show prices in the customer\'s currency'],
  doneOutcome: 'It works as described and is already in the main branch.', doneCriterion: 'It works as described.',
  check: 'Run the tests and look at the result',
  readyLive: 'It is ready: every criterion has its proof, the checks pass and the review found nothing that blocks. When you agree, deliver it.',
  readyAlone: 'Every criterion has its proof, the checks pass and the review found nothing that blocks. I deliver it now.',
  anything: 'This is a demo, so my answers are written in advance. The rest is real: launch the chain from the board, build a Spec by itself, or merge the pull request that is ready.',
}

const es: RailsSceneText = {
  chain: 'Avisos de pedidos',
  preferences: {
    title: 'Elegir qué avisos recibir', problem: 'Cada cliente recibe todos los correos, y muchos acaban en spam.', outcome: 'Cada cliente elige en su cuenta qué avisos de sus pedidos recibe.',
    criteria: ['La página de la cuenta tiene una sección «Avisos» con un interruptor por tipo de aviso.', 'Lo que elige el cliente se guarda y es igual en todos sus dispositivos.'],
    steps: [{ name: 'Guardar las preferencias', says: 'Empiezo por los datos: una fila por cliente, con todos los avisos activados de partida.' }, { name: 'Añadir la sección «Avisos»', says: 'La página de la cuenta ya tiene secciones con interruptores. Sigo el mismo patrón.' }],
    review: 'Las preferencias se guardan por cliente y se leen igual en cada página. Ningún hallazgo bloquea.',
  },
  message: {
    title: 'Correo con el estado del pedido', problem: 'Los correos dicen que algo ha cambiado, pero no qué.', outcome: 'El correo dice el número del pedido, su nuevo estado y qué viene después.',
    criteria: ['El correo muestra el número del pedido, su estado y la fecha de entrega.', 'Se lee bien en texto plano, sin imágenes.'],
    steps: [{ name: 'Escribir el mensaje', says: 'La Spec anterior ya dejó las preferencias en su sitio. Ahora, el mensaje.' }, { name: 'Añadir la versión en texto plano', says: 'Algunas aplicaciones de correo no enseñan imágenes, así que el texto plano dice lo mismo.' }],
    review: 'Las dos versiones dicen lo mismo y los valores van protegidos. Ningún hallazgo bloquea.',
  },
  sending: {
    title: 'Enviar el aviso cuando cambia un pedido', problem: 'Alguien de soporte escribe a mano a los clientes.', outcome: 'Cuando un pedido cambia de estado, el cliente que lo pidió recibe el correo en menos de un minuto.',
    criteria: ['Un cambio de estado envía un correo, y solo uno.', 'Nadie recibe un aviso que ha desactivado.', 'Si el servicio de correo falla, se vuelve a intentar.'],
    steps: [{ name: 'Enviar cuando cambia el estado', says: 'Todo está en esta misma rama: las preferencias y el mensaje. Solo falta unirlos.' }, { name: 'Volver a intentarlo si falla', says: 'Un correo que falla vuelve a la cola, con una espera más larga cada vez.' }],
    review: 'Una clave por pedido y estado impide enviarlo dos veces. Ningún hallazgo bloquea.',
  },
  dates: {
    title: 'Filtrar pedidos por fecha', problem: 'Encontrar los pedidos del mes pasado obliga a pasar página tras página.', outcome: 'La página de pedidos se puede acotar a un intervalo de fechas.',
    criteria: ['La página de pedidos tiene un intervalo de fechas junto a los demás filtros.', 'La dirección guarda el intervalo, para poder compartir la vista.'],
    steps: [{ name: 'Filtrar por intervalo en el servidor', says: 'Los pedidos ya tienen un índice por fecha, así que el filtro es barato.' }, { name: 'Añadir el intervalo a los filtros', says: 'Ahora el control, junto a los filtros que ya existen.' }],
    review: 'El intervalo incluye los dos extremos y respeta la zona horaria del cliente. Ningún hallazgo bloquea.',
  },
  payments: {
    title: 'Probar pagos con tarjeta', problem: 'Los pagos solo se pueden probar con tarjetas reales.', outcome: 'En el entorno de pruebas se puede pagar con una tarjeta de prueba.',
    criteria: ['Una tarjeta de prueba paga un pedido en el entorno de pruebas.', 'El modo de pruebas nunca está activo en producción.'],
    steps: [{ name: 'Conectar el modo de pruebas', says: 'La clave de pruebas ya está. Sigo desde donde me paré.' }, { name: 'Cerrarlo en producción', says: 'En producción, el modo de pruebas se rechaza antes de leer nada.' }],
    review: 'El modo de pruebas no se puede activar en producción. Ningún hallazgo bloquea.',
    stop: 'Falta la clave de pruebas del servicio de pagos. Solo puedes crearla tú: añádela a .env.test como PAYMENTS_TEST_KEY.',
    stopped: 'La conexión está escrita, pero el servicio de pagos pide una clave de pruebas que solo puede crear quien tiene la cuenta. Me paro aquí y dejo el trabajo en su rama.',
  },
  invoice: {
    title: 'Descargar la factura en PDF', problem: 'Los clientes piden sus facturas a soporte por correo.', outcome: 'Cada pedido pagado tiene un botón que descarga su factura en PDF.',
    criteria: ['Cada pedido pagado muestra un botón «Descargar factura».', 'El PDF tiene los datos de la empresa, las líneas y los impuestos.'],
    review: 'Los totales coinciden con el pedido en todos los casos probados. Ningún hallazgo bloquea.',
  },
  done: ['Buscar pedidos por cliente', 'Mantener la sesión abierta una semana', 'Mostrar los precios en la moneda del cliente'],
  doneOutcome: 'Funciona como se describió y ya está en la rama principal.', doneCriterion: 'Funciona como se describió.',
  check: 'Pasar las pruebas y mirar el resultado',
  readyLive: 'Está listo: cada criterio tiene su prueba, las comprobaciones pasan y la revisión no encontró nada que bloquee. Cuando estés de acuerdo, entrégalo.',
  readyAlone: 'Cada criterio tiene su prueba, las comprobaciones pasan y la revisión no encontró nada que bloquee. Lo entrego ahora.',
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: lanza la cadena desde el tablero, construye una Spec por su cuenta o fusiona la pull request que está lista.',
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, RailsSceneText> = { en, es, ...translated('rails') }
export const railsSceneText = (language: string): RailsSceneText => TEXT[language] ?? en
