# Orientarte en la app

Specrails tiene dos modos para el mismo proyecto. Misión, donde empiezas, es una conversación con un agente. El Tablero muestra tus specs y las ejecuciones que las construyen.

## Misión o Tablero

Cambia con **Misión** y **Tablero**, arriba en la barra lateral izquierda. No se pierde nada: una spec creada en una misión está en el Tablero, y una ejecución iniciada en el Tablero aparece en el panel lateral de la misión. En una instalación nueva el selector aparece con tu primera spec o tu primer rail; consulta [qué aparece y cuándo](9-glossary.md#interface-level).

| | Misión | Tablero |
| --- | --- | --- |
| **Qué ves** | Una conversación | Listas de specs y rails que las ejecutan |
| **Cómo trabajas** | Dices lo que quieres; el agente lo hace o lo propone | Eliges specs, las pones en rails y las lanzas |
| **Ideal para** | Explorar, decidir, cambios pequeños, no saber por dónde empezar | Planificar muchas specs, ejecutar varias a la vez |
| **Quién lanza las ejecuciones** | El agente, dentro del nivel que permitas, o tú | Tú |

Una buena regla: empieza en Misión. Pasa al Tablero cuando sepas qué construir y quieras organizar o ejecutar varias specs. Desde el Tablero también puedes preguntar al agente: **Cmd+Shift+A** (**Ctrl+Shift+A**) abre allí el chat del agente.

## Misión

Pulsa **Nueva misión** y escribe lo que quieres en el compositor. Antes de enviarlo, comprueba tres cosas:

- **El proyecto** en el que trabajará el agente, y el modelo de IA y el esfuerzo.
- **El nivel**: lo que puede hacer el agente. Haz clic en él o pulsa **Shift+Tab** para cambiarlo. Una instalación nueva empieza en **Autónomo**.

| Nivel | El agente puede |
| --- | --- |
| **Observa** | Solo leer |
| **Edita** | Crear y cambiar cosas que puedes deshacer |
| **Opera** | Además, lanzar ejecuciones de IA, que cuestan dinero |
| **Autónomo** | Además, borrar y detener cosas |

- **Partir de un problema**, si no sabes bien qué pedir: el agente acuerda primero contigo el [intent](../missions/6-intent-mode.md).

El **panel lateral** de la derecha abre el trabajo sin salir de la conversación: **Trabajos**, **Specs**, **Analíticas**, **Navegador**, **Terminal** y **Archivos**. Empieza oculto; muéstralo con el botón del extremo derecho de la barra de título.

Siguiente: [tu primera misión](../missions/1-first-mission.md).

## Tablero

El Tablero muestra las [specs](../specs/1-specs-and-the-backlog.md) del proyecto y sus [rails](../pipeline/1-rails-and-jobs.md). Añade una spec, arrástrala a un rail y pulsa reproducir. El rail la construye en una copia separada de tu código, así que varios rails pueden ejecutarse a la vez. Cuando termina una ejecución, el rail te pide la revisión.

En el Tablero, la barra lateral derecha tiene las páginas del proyecto: **Tablero**, **Trabajos**, **Analíticas**, **Código** y **Ajustes del proyecto**.

## Lo que comparten los dos modos

- **Barra lateral izquierda**: el cambio de modo, **Loops**, **Plugins** y tus proyectos con sus misiones. Cada barra lateral está mostrada u oculta. Usa los botones de los extremos de la barra de título; arrastra el borde de una barra para cambiar su tamaño.
- **Barra de título**: **Tablero en vivo**, **Analíticas de todos los proyectos**, **Companion**, **Docs**, **Ajustes** y **Pendientes**. Con un tema Graphite, un sol o una luna cambia entre claro y oscuro. Consulta [búsqueda, pendientes y tablero en vivo](7-search-inbox-and-live-board.md).
- Los botones **Atrás** y **Adelante** de la barra de título vuelven a los sitios que visitaste. Haz clic derecho en uno para ver una lista.

En la app nativa, Ajustes se abre en una ventana propia, y también puede hacerlo una [misión](../missions/5-mission-windows.md). En Misión, también lo hacen Loops, Plugins y los detalles de un trabajo.

## La barra de estado

La barra de abajo queda vacía mientras no haya nada que decir:

- **Conexión** muestra **Reconectando…** o **Sin conexión** solo cuando la app pierde su servidor local.
- **Actualización** aparece cuando hay una versión nueva lista. Consulta [actualizaciones](../settings/5-updates.md).
- **Uso del plan** muestra el proveedor más cerca del límite de su suscripción: ámbar desde el 80 %, rojo desde el 90 %. Haz clic para ver los detalles.
- **Recursos de la app** aparece mientras hay trabajo en marcha: CPU, memoria y procesos. En la app nativa, aquí también está **Mantener el ordenador despierto**.
- El **botón del terminal** abre el [terminal del proyecto](../insights/2-the-integrated-terminal.md).

## Atajos de teclado {#shortcuts}

Pulsa **?** para ver la lista completa; su cuadro de búsqueda también busca en esta guía. En Windows y Linux, usa **Ctrl** en lugar de **Cmd** y **Alt** en lugar de **Option**, salvo que la tabla diga otra cosa.

| Teclas | Qué hace |
| --- | --- |
| **Cmd+K** | Buscar y ejecutar acciones |
| **Cmd+B**, **Option+Cmd+B** | Mostrar u ocultar la barra lateral izquierda o derecha |
| **Cmd+J** | Mostrar u ocultar el terminal |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Pendientes |
| **Cmd+Shift+B** | Tablero en vivo |
| **Option+Cmd+1** a **9** | Cambiar de proyecto |
| **Cmd+[**, **Cmd+]** (también **Alt+←**, **Alt+→**) | Atrás, adelante |
| **Cmd+Z** | Deshacer el último cambio |

En una misión:

| Teclas | Qué hace |
| --- | --- |
| **Shift+Tab** | Cambiar el nivel del agente |
| **↑** | Recuperar tu último prompt, desde un compositor vacío |
| **Option+R** | Saltar a la franja de ejecuciones de la misión |
| **P**, **H** | Pausar o entregar el Intent, con la franja de ejecuciones enfocada |
| **Option+Cmd+[**, **Option+Cmd+]** | Moverse entre paneles divididos |
| **Cmd+Shift+Enter** | Maximizar o restaurar un panel |

En el Tablero:

| Teclas | Qué hace |
| --- | --- |
| **Cmd+1** a **5** | Tablero, Trabajos, Analíticas, Agentes, Código |
| **Cmd+Shift+A** | Chat del agente |
| **X** | Seleccionar la spec enfocada |
| **M** | Mover la spec enfocada a un estado o a un rail |
| **Cmd+A** | Seleccionar todas las specs de la columna |
