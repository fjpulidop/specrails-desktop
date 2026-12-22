/** The words of the Plugins scene in each language: the Jira site it connects to, its issues, and the work on one of them. */
import { translated } from './text'

export interface PluginsSceneText {
  /** The Jira project: its name, its workflow and the names of the fields it shows. */
  project: string
  statuses: [todo: string, progress: string, review: string, done: string]
  fields: { reporter: string; type: string; story: string }
  epic: string
  issues: Array<{ title: string; description: string }>
  /** The work on the first issue. */
  step: { name: string; says: string }
  review: string
  anything: string
}

const en: PluginsSceneText = {
  project: 'Online shop',
  statuses: ['To Do', 'In Progress', 'In Review', 'Done'],
  fields: { reporter: 'Reporter', type: 'Type', story: 'Bug' },
  epic: 'Checkout',
  issues: [
    { title: 'Postal codes with a space are refused', description: 'Customers who type a space before or after their postal code cannot finish the order.' },
    { title: 'The confirmation email shows the wrong total', description: 'When an order has a discount, the email still says the price without it.' },
    { title: 'Show the delivery date in the order list', description: 'Support opens each order just to read its date.' },
  ],
  step: { name: 'Trim the postal code before checking it', says: 'The check runs on the text as typed. It should run on the postal code itself.' },
  review: 'The check and what is stored use the same clean value. No finding blocks.',
  anything: 'This is a demo, so my answers are written in advance. The rest is real: try the board, the plugins and the connection to Jira.',
}

const es: PluginsSceneText = {
  project: 'Tienda en línea',
  statuses: ['Por hacer', 'En curso', 'En revisión', 'Hecho'],
  fields: { reporter: 'Informador', type: 'Tipo', story: 'Error' },
  epic: 'Pago',
  issues: [
    { title: 'Se rechazan los códigos postales con un espacio', description: 'Los clientes que escriben un espacio antes o después del código postal no pueden terminar el pedido.' },
    { title: 'El correo de confirmación muestra un total equivocado', description: 'Cuando un pedido tiene descuento, el correo sigue diciendo el precio sin él.' },
    { title: 'Mostrar la fecha de entrega en la lista de pedidos', description: 'Soporte abre cada pedido solo para leer su fecha.' },
  ],
  step: { name: 'Limpiar el código postal antes de comprobarlo', says: 'La comprobación mira el texto tal como se escribió. Debe mirar el código postal en sí.' },
  review: 'La comprobación y lo que se guarda usan el mismo valor limpio. Ningún hallazgo bloquea.',
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: prueba el tablero, los plugins y la conexión con Jira.',
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, PluginsSceneText> = { en, es, ...translated('plugins') }
export const pluginsSceneText = (language: string): PluginsSceneText => TEXT[language] ?? en
