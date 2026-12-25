/** The words of the Projects scene in each language: the idea, the workspace the agent proposes, and the Intent it writes once the project exists. */
import { translated } from './text'

export interface ProjectsSceneText {
  /** The app's own first line of a mission that looks for its project (`agent:workspaceMission.opening`). */
  opening: string
  title: string
  ask: string
  /** Before the workspace card. */
  reply: string
  /** And before that, to a person who had another idea. */
  example: string
  project: string
  reason: string
  why: { orders: string; web: string; map: string }
  /** Once the project is there. */
  ready: string
  /** `shown`: how each criterion is, in the same order. */
  intent: { title: string; problem: string; outcome: string; criteria: string[]; shown: string[]; outOfScope: string[] }
  steps: { data: string; page: string; link: string; check: string }
  says: { data: string; page: string; link: string }
  review: string
  readyLive: string
  readyAlone: string
  anything: string
  /** Missions of the other projects, for the list. */
  others: { app: string; docs: string }
  /** Cards of the other projects. */
  cards: { app: string[]; docs: string[] }
}

const en: ProjectsSceneText = {
  opening: "What do you want to achieve? What's your mission for today? Tell me the idea and I'll find the repositories that fit it and create a project for you. And if you'd rather start a brand-new project, just ask: I'll create it and add it to Specrails for you.",
  title: 'Follow deliveries on a map',
  ask: 'Our customers keep calling to ask where their order is. I want them to follow the delivery on a map, from the shop.',
  reply: 'Two of your repositories already have most of it: `orders-api` knows where each order is, and `shop-web` is what customers see. The map itself exists nowhere yet, so I would give it its own repository.\n\nThis is the workspace I propose. Untick what you do not want, change the name or the folders, and approve it.',
  example: 'My answers here are written in advance, so let me show you with an example: customers who follow their delivery on a map.',
  project: 'Delivery map',
  reason: 'Following a delivery needs the position of the order, the page the customer opens and a map to draw it on.',
  why: { orders: 'Knows the status and the position of each order.', web: 'The page where customers look at their orders.', map: 'The map: nothing like it exists yet.' },
  ready: 'The project is ready, and this mission now works in it. `orders-api` already stores where each order is, so most of the work is showing it.\n\nThe Intent is ready too: there is nothing in it you have to decide.',
  intent: {
    title: 'Follow a delivery on a map', problem: 'Customers call support to ask where their order is.', outcome: 'From their order, a customer sees on a map where the delivery is and when it arrives.',
    criteria: ['An order on its way has a "Follow delivery" link.', 'The map shows the last known position and the expected time.', 'The position on the map is never more than a minute old.'], shown: ['A test opens an order on its way and finds the link.', 'A test gives the map a position and looks at what it draws.', 'A test moves the clock forward one minute and checks how old the position is.'], outOfScope: ['Messages to the driver.'],
  },
  steps: { data: 'Give the position of an order', page: 'Draw it on the map', link: 'Add the link to the order', check: 'Run the tests of the three repositories' },
  says: {
    data: 'I start in `orders-api`: the position is already stored, it only has to be given out.',
    page: 'Now the new repository: the map asks for the position every thirty seconds.',
    link: 'Last, `shop-web`: orders on their way get the link.',
  },
  review: 'The three changes agree on the shape of the position, and an order without one shows a clear message. No finding blocks.',
  readyLive: 'It is ready: every criterion has its proof, in the repository where it belongs. When you agree, deliver it: each repository gets its own pull request.',
  readyAlone: 'Every criterion has its proof and the review found nothing that blocks. I deliver it now, with a pull request in each repository.',
  anything: 'This is a demo, so my answers are written in advance. The rest is real: press “Add project”, open the settings of one to see its repositories, or go back to the mission that proposes one.',
  others: { app: 'Faster search on the orders page', docs: 'A guide for new customers' },
  cards: { app: ['Export customers to CSV', 'Filter orders by date', 'Invoices in PDF'], docs: ['First steps, in five minutes', 'Search in the documentation'] },
}

const es: ProjectsSceneText = {
  opening: '¿Qué objetivo quieres alcanzar? ¿Cuál es tu misión para hoy? Cuéntame la idea y te busco los repositorios que encajen con ella y te creo un proyecto. Y si prefieres un proyecto completamente nuevo, pídemelo: lo crearé y lo añadiré a Specrails por ti.',
  title: 'Seguir las entregas en un mapa',
  ask: 'Los clientes no paran de llamar para preguntar dónde está su pedido. Quiero que puedan seguir la entrega en un mapa, desde la tienda.',
  reply: 'Dos de tus repositorios ya tienen casi todo: `orders-api` sabe dónde está cada pedido y `shop-web` es lo que ven los clientes. El mapa aún no existe en ningún sitio, así que le daría su propio repositorio.\n\nEste es el espacio de trabajo que propongo. Desmarca lo que no quieras, cambia el nombre o las carpetas, y apruébalo.',
  example: 'Aquí mis respuestas están escritas de antemano, así que te lo enseño con un ejemplo: clientes que siguen su entrega en un mapa.',
  project: 'Mapa de entregas',
  reason: 'Seguir una entrega necesita la posición del pedido, la página que abre el cliente y un mapa donde dibujarla.',
  why: { orders: 'Sabe el estado y la posición de cada pedido.', web: 'La página donde los clientes miran sus pedidos.', map: 'El mapa: todavía no hay nada parecido.' },
  ready: 'El proyecto está listo y esta misión ya trabaja en él. `orders-api` ya guarda dónde está cada pedido, así que casi todo el trabajo es enseñarlo.\n\nEl Intent también está listo: no tienes que decidir nada.',
  intent: {
    title: 'Seguir una entrega en un mapa', problem: 'Los clientes llaman a soporte para preguntar dónde está su pedido.', outcome: 'Desde su pedido, un cliente ve en un mapa dónde está la entrega y cuándo llega.',
    criteria: ['Un pedido en camino tiene un enlace «Seguir la entrega».', 'El mapa muestra la última posición conocida y la hora prevista.', 'La posición del mapa nunca tiene más de un minuto.'], shown: ['Una prueba abre un pedido en camino y encuentra el enlace.', 'Una prueba le da al mapa una posición y mira lo que dibuja.', 'Una prueba adelanta el reloj un minuto y mira de cuándo es la posición.'], outOfScope: ['Mensajes al repartidor.'],
  },
  steps: { data: 'Dar la posición de un pedido', page: 'Dibujarla en el mapa', link: 'Añadir el enlace al pedido', check: 'Pasar las pruebas de los tres repositorios' },
  says: {
    data: 'Empiezo en `orders-api`: la posición ya se guarda, solo hay que darla.',
    page: 'Ahora, el repositorio nuevo: el mapa pide la posición cada treinta segundos.',
    link: 'Por último, `shop-web`: los pedidos en camino reciben el enlace.',
  },
  review: 'Los tres cambios coinciden en la forma de la posición, y un pedido que no la tiene muestra un mensaje claro. Nada bloquea.',
  readyLive: 'Está listo: cada criterio tiene su prueba, en el repositorio que le toca. Cuando estés de acuerdo, entrégalo: cada repositorio recibe su propia pull request.',
  readyAlone: 'Cada criterio tiene su prueba y la revisión no encontró nada que bloquee. Lo entrego ahora, con una pull request en cada repositorio.',
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: pulsa «Añadir proyecto», abre los ajustes de alguno para ver sus repositorios o vuelve a la misión que propone uno.',
  others: { app: 'Búsqueda más rápida en la página de pedidos', docs: 'Una guía para clientes nuevos' },
  cards: { app: ['Exportar clientes a CSV', 'Filtrar pedidos por fecha', 'Facturas en PDF'], docs: ['Primeros pasos, en cinco minutos', 'Buscar en la documentación'] },
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, ProjectsSceneText> = { en, es, ...translated('projects') }
export const projectsSceneText = (language: string): ProjectsSceneText => TEXT[language] ?? en
