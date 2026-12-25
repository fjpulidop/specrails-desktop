/** The words of the Intent scene in each language: what the person and the agent say, and what the Intent itself says. The app's own labels come from its locales. */
import { translated } from './text'

/** Another way, and what choosing it writes: a criterion, and how it is shown. */
export interface OtherWay { text: string; criterion: string; shown: string }

export interface IntentSceneText {
  title: string
  ask: string
  /** What the agent says before it looks at the project, and after. */
  looks: string
  reply: string
  intent: {
    title: string; problem: string; outcome: string; seeing: string
    criteria: Array<{ text: string; shown: string; kind?: 'judgement' }>
    constraints: string[]
    /** Theirs to decide. The criteria already say what the recommended answer does. */
    question: { text: string; changes: string; recommended: string; other: OtherWay }
    /** What the agent does if nobody says otherwise. */
    decisions: Array<{ text: string; reason: string; otherwise: OtherWay }>
    /** Why each place matters, and how it works today. */
    found: { page: string; filters: string; today: string }
  }
  /** What Auto Check asked of it, and what the project already answers. */
  settled: { asks: string; answer: string }
  build: {
    look: string; button: string; file: string; check: string
    lookSays: string; buttonSays: string; fileSays: string
    judgementNote: string
    reviewSummary: string
    readyLive: string; readyAlone: string
  }
  /** Once delivered: a change the person asks for, which the Spec says first, and a conflict with what others merged. */
  later: { criterion: { text: string; shown: string }; correctionSays: string; correctionReady: string; conflictSays: string; conflictReady: string }
  anything: string
  /** Other missions of the project, for the list beside the conversation. */
  others: string[]
}

const en: IntentSceneText = {
  title: 'Export customers to CSV',
  ask: 'Our support team copies the customer list by hand into spreadsheets every week. Can we let them export it?',
  looks: 'First I will look at how the Customers page works today.',
  reply: 'The Customers page already keeps its rows in one place, so the export can read them from there.\n\nI only need one thing from you: which customers go in the file when there are filters on.',
  intent: {
    title: 'Export customers to CSV',
    problem: 'Support copies the customer list by hand into spreadsheets every week, and mistakes slip in.',
    outcome: 'From the Customers page, support downloads the customer list as a CSV file, in one click.',
    seeing: 'Open Customers, leave "Active" on and press "Export CSV": the file downloads.',
    criteria: [
      { text: 'The Customers page has an "Export CSV" button beside the filters.', shown: 'A test presses it and the file downloads.' },
      { text: 'With "Active" on and 38 customers on screen, the file has those 38, one per row, with the columns on screen.', shown: 'A test filters the list, exports it and compares the rows.' },
      { text: 'The button looks like part of the toolbar.', shown: 'You look at it on the page, beside the filters.', kind: 'judgement' },
    ],
    constraints: ['No new dependencies: that is a rule of the project.'],
    question: {
      text: 'With filters on, which customers go in the file?', changes: 'With "Active" on, the page shows 38 of 2,140 customers.',
      recommended: 'Only the ones on screen',
      other: { text: 'All of them', criterion: 'With "Active" on and 38 customers on screen, the file has all 2,140, one per row, with the columns on screen.', shown: 'A test filters the list, exports it and finds every customer in the file.' },
    },
    decisions: [
      { text: 'The values are separated by commas.', reason: 'Spreadsheets in English open the file in columns that way, without asking anything.', otherwise: { text: 'They are separated by semicolons.', criterion: 'The values are separated by semicolons.', shown: 'A test reads the first line of the file.' } },
      { text: 'With no customers to export, the button is disabled.', reason: 'A file with no customers would look like a mistake.', otherwise: { text: 'It downloads a file with only the headers.', criterion: 'With no customers to export, the file has only the headers.', shown: 'A test filters until no customers are left and opens the file.' } },
    ],
    found: { page: 'The page, with its filters and its toolbar.', filters: 'It holds the rows shown on screen.', today: 'The page loads every customer and filters them in the browser.' },
  },
  settled: { asks: 'Is there a limit to how many customers can be exported?', answer: 'No: the page already loads them all at once.' },
  build: {
    look: 'Read the Customers page and its filters', button: 'Add the "Export CSV" button', file: 'Write the file, one row per customer', check: 'Run the tests and look at the result',
    lookSays: 'I will start with the page and its filters, to see where it keeps the customers.',
    buttonSays: 'They are all in one place already. The button can read them from there.',
    fileSays: 'Now the file itself: one row per customer, with quotes where a value needs them.',
    judgementNote: 'Open Customers and look at the toolbar: the button uses the same size and style as the filters beside it.',
    reviewSummary: 'The file has the customers and the columns the Spec asks for. Quotes and separators inside the values are covered by tests.',
    readyLive: 'It is ready: every criterion has its proof, the checks pass and the review found nothing that blocks. One criterion is yours to judge: how the button looks in the toolbar. When you agree, deliver it.',
    readyAlone: 'Every criterion has its proof, the checks pass and the review found nothing that blocks. I deliver it now.',
  },
  later: {
    criterion: { text: 'The name of the file includes the date, as in customers-2026-03-14.csv.', shown: 'A test looks at the name of the file it downloads.' },
    correctionSays: 'I have added it to the Spec. The export already has everything it needs: only the name of the file changes.',
    correctionReady: 'It is done and the tests pass. This is newer than what went out: deliver again and it goes to the same pull request.',
    conflictSays: 'Someone else changed the same toolbar in main. I bring it into the branch and keep both changes.',
    conflictReady: 'The conflict is resolved: both buttons are in the toolbar and the tests pass. It is delivered again, in the same pull request.',
  },
  anything: 'This is a demo, so my answers are written in advance. The rest is real: open the Intent, choose the other answer, change a decision, and build it now or leave it to build alone.',
  others: ['Faster search on the orders page', 'Dark theme for the public site'],
}

const es: IntentSceneText = {
  title: 'Exportar clientes a CSV',
  ask: 'El equipo de soporte copia a mano la lista de clientes en hojas de cálculo cada semana. ¿Podemos dejar que la exporten?',
  looks: 'Primero miro cómo funciona hoy la página de Clientes.',
  reply: 'La página de Clientes ya tiene sus filas en un solo sitio, así que la exportación puede leerlas de ahí.\n\nSolo necesito una cosa de ti: qué clientes van en el archivo cuando hay filtros puestos.',
  intent: {
    title: 'Exportar clientes a CSV',
    problem: 'Soporte copia a mano la lista de clientes en hojas de cálculo cada semana, y se cuelan errores.',
    outcome: 'Desde la página de Clientes, soporte descarga la lista de clientes en un archivo CSV, con un clic.',
    seeing: 'Abre Clientes, deja puesto «Activos» y pulsa «Exportar CSV»: el archivo se descarga.',
    criteria: [
      { text: 'La página de Clientes tiene un botón «Exportar CSV» junto a los filtros.', shown: 'Una prueba lo pulsa y el archivo se descarga.' },
      { text: 'Con «Activos» puesto y 38 clientes en pantalla, el archivo tiene esos 38, uno por fila, con las columnas que se ven.', shown: 'Una prueba filtra la lista, la exporta y compara las filas.' },
      { text: 'El botón parece parte de la barra.', shown: 'Lo miras en la página, junto a los filtros.', kind: 'judgement' },
    ],
    constraints: ['Ninguna dependencia nueva: lo pide el proyecto.'],
    question: {
      text: 'Con filtros puestos, ¿qué clientes van en el archivo?', changes: 'Con «Activos» puesto, la página enseña 38 de 2140 clientes.',
      recommended: 'Solo los que se ven en pantalla',
      other: { text: 'Todos', criterion: 'Con «Activos» puesto y 38 clientes en pantalla, el archivo tiene los 2140, uno por fila, con las columnas que se ven.', shown: 'Una prueba filtra la lista, la exporta y encuentra a todos en el archivo.' },
    },
    decisions: [
      { text: 'Los valores van separados por punto y coma.', reason: 'Las hojas de cálculo en español abren así el archivo en columnas, sin preguntar nada.', otherwise: { text: 'Van separados por comas.', criterion: 'Los valores van separados por comas.', shown: 'Una prueba lee la primera línea del archivo.' } },
      { text: 'Si no hay clientes que exportar, el botón está desactivado.', reason: 'Un archivo sin clientes parecería un error.', otherwise: { text: 'Descarga un archivo solo con las cabeceras.', criterion: 'Si no hay clientes que exportar, el archivo tiene solo las cabeceras.', shown: 'Una prueba filtra hasta que no queda ningún cliente y abre el archivo.' } },
    ],
    found: { page: 'La página, con sus filtros y su barra.', filters: 'Guarda las filas que se ven.', today: 'La página carga a todos los clientes y los filtra en el navegador.' },
  },
  settled: { asks: '¿Hay un límite de clientes que se puedan exportar?', answer: 'No: la página ya los carga todos de una vez.' },
  build: {
    look: 'Leer la página de Clientes y sus filtros', button: 'Añadir el botón «Exportar CSV»', file: 'Escribir el archivo, una fila por cliente', check: 'Pasar las pruebas y mirar el resultado',
    lookSays: 'Empiezo por la página y sus filtros, para ver dónde tiene a los clientes.',
    buttonSays: 'Ya están todos en un solo sitio. El botón puede leerlos de ahí.',
    fileSays: 'Ahora, el archivo: una fila por cliente, con comillas donde un valor las necesite.',
    judgementNote: 'Abre Clientes y mira la barra: el botón usa el mismo tamaño y estilo que los filtros que tiene al lado.',
    reviewSummary: 'El archivo tiene los clientes y las columnas que pide la Spec. Las comillas y los separadores dentro de los valores están cubiertos por pruebas.',
    readyLive: 'Está listo: cada criterio tiene su prueba, las comprobaciones pasan y la revisión no encontró nada que bloquee. Un criterio te toca juzgarlo a ti: cómo queda el botón en la barra. Cuando estés de acuerdo, entrégalo.',
    readyAlone: 'Cada criterio tiene su prueba, las comprobaciones pasan y la revisión no encontró nada que bloquee. Lo entrego ahora.',
  },
  later: {
    criterion: { text: 'El nombre del archivo lleva la fecha, como en clientes-2026-03-14.csv.', shown: 'Una prueba mira el nombre del archivo que se descarga.' },
    correctionSays: 'Lo he añadido a la Spec. La exportación ya tiene todo lo que necesita: solo cambia el nombre del archivo.',
    correctionReady: 'Hecho, y las pruebas pasan. Esto es más nuevo que lo que salió: entrega de nuevo y va a la misma pull request.',
    conflictSays: 'Alguien ha cambiado la misma barra en main. Lo traigo a la rama y conservo los dos cambios.',
    conflictReady: 'El conflicto está resuelto: los dos botones están en la barra y las pruebas pasan. Está entregado de nuevo, en la misma pull request.',
  },
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: abre el Intent, elige la otra respuesta, cambia una decisión y construye la Spec ahora o deja que se construya sola.',
  others: ['Búsqueda más rápida en la página de pedidos', 'Tema oscuro para el sitio público'],
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, IntentSceneText> = { en, es, ...translated('intent') }
export const intentSceneText = (language: string): IntentSceneText => TEXT[language] ?? en
