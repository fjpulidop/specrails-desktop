# Trabaja con varias misiones

Hablar con el agente es la forma principal de trabajar con Specrails. Esta página explica dónde está el chat, cómo tener varias misiones una junto a otra y qué consume una misión.

## Dónde está el chat

- **En Misión** (donde empiezas), la misión es el chat. Ocupa la ventana, y la barra lateral izquierda enumera tus proyectos y misiones.
- **En el Tablero**, el agente espera en una burbuja flotante. Haz clic en ella, o pulsa **Cmd+Shift+A** (**Ctrl+Shift+A** en Windows y Linux), para hablar mientras miras el tablero.
- **En otro de tus ordenadores**, si el proyecto está en un perfil en la nube, puedes leer las misiones que están en este y [seguirlas allí](../cloud/2-several-computers.md#continue-here). Solo un ordenador a la vez escribe en una misión.

## Mira qué consume una misión

**Consumo**, junto al cuadro de mensaje, muestra los tokens y el coste de la misión, por agente: el agente principal y sus subagentes. Te avisa cuando la conversación ocupa la mayor parte de la ventana del agente. Cuando está casi llena, `/compact` (o **Empezar de cero con un resumen**) inicia una sesión nueva que solo conoce un resumen de la misión. Tu historial se conserva.

## Trabaja en varias misiones a la vez

- **Abre una junto a otra.** Arrastra una misión desde la barra lateral sobre aquella en la que estás. O haz clic derecho sobre ella y elige **Vista dividida**, **Abrir a la derecha** o **Abrir debajo**.
- **Empieza una nueva a su lado.** Usa la flecha junto a **Nueva misión**: **Abrir a la derecha**, **Abrir debajo** o **Abrir en una ventana nueva**.
- **Organízalas.** **Dividir y organizar paneles**, en la parte superior de cada misión, mueve, intercambia, maximiza o cierra un panel. Arrastra la línea entre dos paneles para cambiar su tamaño. Cerrar un panel nunca detiene la misión.

## Mantén tus misiones en orden

- **Renombrar:** haz doble clic en el nombre en la barra lateral.
- **Filtrar:** el icono junto a **Proyectos** muestra las misiones **Todas**, **Activas** (trabajando ahora mismo) o **Archivadas**.
- **Favoritas:** **Añadir a favoritas** mantiene una misión arriba del todo. Tu móvil muestra [las mismas favoritas](../integrations/4-mobile-companion.md).
- **Archivar** deja una misión terminada en solo lectura hasta que la recuperas con **Restaurar**. Las misiones eliminadas de un proyecto se quedan 30 días en **Eliminados recientemente**, dentro del proyecto.

Selecciona texto en una misión para volver a usarlo: **Preguntar sobre esto** (una pregunta aparte que no se guarda), **Añadir a la misión** o **Empezar una misión aparte**.

## Subagentes {#sub-agents}

Algunos proveedores reparten una tarea entre subagentes que trabajan en paralelo. Están activados por defecto, y cada uno suma al coste. Desactívalos en **Ajustes del proyecto ▸ Subagentes**, o elige ahí, en **Ejecutar subagentes con**, otro proveedor y otro modelo para ellos.

## Conectores

Las misiones pueden usar los conectores y servidores MCP que configuraste en Claude o Codex. Empiezan activados, y algunos añaden miles de tokens a cada petición. **Ajustes ▸ Proveedores de IA ▸ Conectores en las misiones** los enumera: desactiva los que no necesites. **Medir tamaños** estima cuánto añade cada uno.
