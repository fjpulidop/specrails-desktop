# Habla con el agente

Hablar con el agente es la forma principal de trabajar con Specrails. Cada conversación es una **misión**: dices qué quieres, y el agente lee tu proyecto, escribe specs, lanza trabajo y te trae las decisiones.

## Dónde está el chat

- **En Misión** (donde empiezas), la misión es el chat. Ocupa toda la ventana, y la barra lateral izquierda lista tus proyectos y misiones.
- **En el Tablero**, el agente espera en una burbuja flotante. Haz clic en ella, o pulsa **Cmd+Shift+A** (**Ctrl+Shift+A** en Windows y Linux), para hablar mientras miras el tablero.

## Pide algo

Describe el resultado que quieres y los límites. Escribe `@` para añadir un archivo, un rail u otro contexto, y `#` para añadir una spec. Los números de spec y los ids de ejecución en las respuestas son enlaces.

Para construir un cambio junto con el agente, parte del problema: consulta [Intent](../missions/6-intent-mode.md).

Si el agente está ocupado, tu mensaje espera su turno. Puedes editarlo, borrarlo o usar **Guiar** para entregarlo sin detener al agente. Consulta [guiar](../missions/2-steering-and-receipts.md).

## Elige qué puede hacer el agente

El nivel junto al cuadro de mensaje fija el límite. Pulsa **Shift+Tab** para cambiarlo. Cada nivel incluye los anteriores:

| Nivel | Qué puede hacer |
| --- | --- |
| **Observa** | Solo leer; nada cambia |
| **Edita** | Crear y editar specs y ajustes |
| **Opera** | Lanzar trabajo de IA que cuesta dinero |
| **Autónomo** | Borrar y detener cosas |

Las misiones empiezan en **Autónomo** hasta que eliges otro nivel; después, Specrails recuerda tu elección. Subir a **Autónomo** te pide confirmación. Si una acción necesita un nivel superior, el agente se detiene y te dice cuál.

## Sigue el trabajo

**Plan** muestra la lista de tareas del agente a medida que avanza. Cuando lanza una ejecución, una franja sobre el cuadro de mensaje muestra qué está haciendo, el tiempo y el coste hasta ahora, y ofrece lo que necesita de ti. Haz clic en la franja para ver la ejecución entera.

## Mira cuánto contexto queda

El anillo pequeño junto al cuadro de mensaje muestra cuánto de la misión sigue teniendo a la vista la IA. Haz clic para ver las cifras. Cuando está casi lleno, **Empezar de cero con un resumen** inicia una sesión nueva que solo conoce un resumen de la misión. Tu historial se conserva.

## Trabaja en varias misiones a la vez

- **Abre una junto a otra.** Arrastra una misión desde la barra lateral sobre la que tienes abierta. O haz clic derecho en ella y elige **Vista dividida**, **Abrir a la derecha** o **Abrir debajo**.
- **Empieza una nueva a su lado.** Usa la flecha junto a **Nueva misión**: **Abrir a la derecha**, **Abrir debajo** o **Abrir en una ventana nueva**.
- **Ordénalas.** **Dividir y organizar paneles**, en la parte superior de cada misión, mueve, intercambia, maximiza o cierra un panel. Arrastra la línea entre dos paneles para cambiar su tamaño. Cerrar un panel nunca detiene la misión.

## Mantén tus misiones en orden

- **Renombrar:** haz doble clic en el nombre en la barra lateral.
- **Filtrar:** el icono junto a **Proyectos** muestra misiones **Todas**, **Activas** (trabajando ahora mismo) o **Archivadas**.
- **Favoritas:** **Añadir a favoritas** mantiene una misión arriba. Tu móvil muestra [las mismas favoritas](4-mobile-companion.md).
- **Archivar** deja una misión terminada en solo lectura hasta que la **Restaures**. Las misiones borradas permanecen en **Eliminados recientemente** durante 30 días.

Selecciona texto en una misión para reutilizarlo: **Preguntar sobre esto** (una pregunta aparte que no se guarda), **Añadir a la misión** o **Empezar una misión aparte**.

## Sub-agentes

Algunos proveedores reparten una tarea entre sub-agentes que trabajan en paralelo. Están activados por defecto, y cada uno suma coste. Desactívalos en **Ajustes del proyecto ▸ Sub-agentes**, o elige ahí, en **Ejecutar sub-agentes con**, otro proveedor y modelo para ellos.

## Conectores

Las misiones pueden usar los conectores y servidores MCP que configuraste en Claude o Codex. Empiezan activados, y algunos suman miles de tokens a cada petición. **Ajustes ▸ Proveedores de IA ▸ Conectores en las misiones** los lista: desactiva los que no necesites. **Medir tamaños** estima cuánto suma cada uno.
