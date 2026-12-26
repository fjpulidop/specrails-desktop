# Orientarte en la app

Specrails tiene dos modos para el mismo proyecto. Misión, donde empiezas, es una conversación con un agente. El Tablero muestra tus Specs y los rails que las construyen.

## Misión o Tablero

Cambia con **Misión** y **Tablero**, arriba en la barra lateral izquierda. No se pierde nada: una Spec guardada en una misión está en el Tablero, y una Spec lanzada desde el Tablero abre su propia conversación. En una instalación nueva el selector aparece con tu primera Spec; consulta [qué aparece y cuándo](8-glossary.md#interface-level).

| | Misión | Tablero |
| --- | --- | --- |
| **Qué ves** | Una conversación | Tus Specs y los rails que las construyen |
| **Cómo trabajas** | Dices lo que quieres; el agente lo define contigo y lo construye | Repasas todas las Specs a la vez, las lanzas, las encadenas y las sigues |
| **Ideal para** | Explorar, decidir, construir con el agente | Verlo todo, dejar varias Specs construyéndose a la vez |

Una buena regla: empieza en Misión. Pasa al Tablero para ver cómo va cada Spec.

## Misión

Pulsa **Nueva misión**, elige el proyecto, el modelo de IA y el esfuerzo, y escribe lo que quieres. Consulta [tu primera misión](../missions/1-first-mission.md).

El **panel lateral** de la derecha abre el trabajo sin salir de la conversación: **Rails**, **Specs**, **Analíticas**, **Navegador**, **Terminal** y **Archivos**. Empieza oculto; muéstralo con el botón del extremo derecho de la barra de título.

## Tablero

El Tablero muestra las [Specs](../specs/1-specs-and-the-board.md) del proyecto, cada tarjeta con el estado de su Spec. A su lado, los [rails](../building/1-live-or-alone.md#rails-list) listan las Specs que el agente construye solo, con las [cadenas](../building/4-chains.md) encima. **Nueva Spec** abre una misión nueva: toda Spec nace de una conversación.

La barra lateral derecha tiene las páginas del proyecto: **Tablero**, **Analíticas**, **Código** y **Ajustes del proyecto**.

## Lo que comparten los dos modos

- **Barra lateral izquierda**: el cambio de modo, **Plugins** y tus proyectos con sus misiones. Cada barra lateral está mostrada u oculta. Usa los botones de los extremos de la barra de título; arrastra el borde de una barra para cambiar su tamaño.
- **Barra de título**: **Analíticas de todos los proyectos**, **Companion**, **Docs**, **Ajustes** y [Pendientes](7-the-inbox.md). Con un tema Graphite, un sol o una luna cambia entre claro y oscuro.
- **Perfiles**, a la izquierda de la barra de título, elige qué proyectos ves: los que solo están en este ordenador o los de un [perfil en la nube](../cloud/1-profiles.md).
- Los botones **Atrás** y **Adelante** de la barra de título vuelven a los sitios que visitaste. Haz clic derecho en uno para ver una lista.

En la app nativa, Ajustes se abre en una ventana propia, y también puede hacerlo una [misión](../missions/5-mission-windows.md).

## Busca y actúa con ⌘K

Pulsa **Cmd+K** (**Ctrl+K** en Windows y Linux). Con el cuadro vacío, **Volver a** lista tus misiones más recientes; **Cmd/Ctrl+1** a **6** abre una directamente. Escribe para buscar misiones, proyectos y Specs, o empieza con un prefijo para buscar en una sola fuente:

| Prefijo | Busca |
| --- | --- |
| `#` | Specs del proyecto abierto; `#12` encuentra la Spec 12 |
| `@` | Misiones, por título y contenido de la conversación |
| `/` | Ajustes de Desktop y del proyecto, abiertos en el bloque correcto |
| `f:` | Archivos del proyecto abierto |
| `?` | Páginas y encabezados de esta guía |
| `>` | Acciones |

La búsqueda ignora mayúsculas y acentos. Las acciones solo aparecen donde funcionan, y cada una muestra su atajo de teclado.

## La barra de estado

La barra de abajo queda vacía mientras no haya nada que decir:

- **Conexión** muestra **Reconectando…** o **Sin conexión** solo cuando la app pierde su servidor local.
- **Actualizar** aparece cuando hay una versión nueva lista. Consulta [actualizaciones](../settings/5-updates.md).
- **Uso del plan** muestra el proveedor más cerca del límite de su suscripción: ámbar desde el 80 %, rojo desde el 90 %. Haz clic para ver los detalles.
- **Recursos de la app** aparece mientras hay trabajo en marcha: CPU, memoria y procesos. En la app nativa, aquí también está **Mantener el ordenador despierto**.
- El **botón del terminal** abre el [terminal del proyecto](../insights/2-the-integrated-terminal.md).

## Atajos de teclado {#shortcuts}

Pulsa **?** para ver la lista completa; su cuadro de búsqueda también busca en esta guía. En Windows y Linux, usa **Ctrl** en lugar de **Cmd** y **Alt** en lugar de **Option**, salvo que la tabla diga otra cosa.

| Teclas | Qué hace |
| --- | --- |
| **Cmd+K** | Buscar y lanzar acciones |
| **Cmd+B**, **Option+Cmd+B** | Mostrar u ocultar la barra lateral izquierda o derecha |
| **Cmd+J** | Mostrar u ocultar el terminal |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Pendientes |
| **Option+Cmd+1** a **9** | Cambiar de proyecto |
| **Cmd+[**, **Cmd+]** (también **Alt+←**, **Alt+→**) | Atrás, adelante |
| **Cmd+Z** | Deshacer el último cambio |

En una misión:

| Teclas | Qué hace |
| --- | --- |
| **↑** | Editar un mensaje en cola, con el cuadro de mensaje vacío |
| **/**, **@** | Comandos, menciones |
| **Esc** | Interrumpir el turno del agente |
| **Option+Cmd+[**, **Option+Cmd+]** | Moverse entre paneles divididos |
| **Cmd+Shift+Enter** | Maximizar o restaurar un panel |

En el Tablero:

| Teclas | Qué hace |
| --- | --- |
| **J**, **K** | Spec siguiente, anterior |
| **X** | Seleccionar la Spec enfocada |
| **M** | Mover la Spec enfocada |
| **Cmd+A** | Seleccionar todas las Specs de la columna |
