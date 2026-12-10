# Búsqueda, pendientes y tablero en vivo

Tres lugares te ayudan a seguir varios proyectos a la vez: la paleta de comandos encuentra cosas y ejecuta acciones, la bandeja **Pendientes** lista lo que espera por ti, y el tablero en vivo muestra todas las ejecuciones en una sola vista.

## Busca y actúa con ⌘K

Pulsa **Cmd+K** (**Ctrl+K** en Windows y Linux). Con el cuadro vacío, **Volver a** lista tus misiones y trabajos más recientes; **Cmd/Ctrl+1** a **6** abre uno directamente. Escribe para buscar misiones, proyectos, specs y trabajos recientes, o empieza con un prefijo para buscar en una sola fuente:

| Prefijo | Busca |
| --- | --- |
| `#` | Specs del proyecto abierto; `#12` encuentra la spec 12 |
| `@` | Misiones, por título y contenido de la conversación |
| `/` | Ajustes de Desktop y del proyecto, abiertos en el bloque correcto |
| `f:` | Archivos del proyecto abierto |
| `log:` | Un índice compacto de los logs de trabajos: comandos, nombres de loops, fases y diagnósticos de fallos |
| `?` | Páginas y encabezados de esta guía |
| `>` | Acciones: nueva spec, lanzar o mover una spec, abrir su revisión, entregar o pausar un Intent, cambiar de tema o de modo, ejecutar un loop, deshacer y más |

La búsqueda ignora mayúsculas y acentos. Las acciones solo aparecen donde funcionan, y cada una muestra su atajo de teclado.

## Responde a los pendientes {#inbox}

El botón **Pendientes** de la barra de título (**Cmd+Shift+I**, **Ctrl+Alt+I** en Windows y Linux) abre la lista de lo que necesita tu atención: revisiones listas para decidir, preguntas que un agente espera que respondas, ejecuciones fallidas o bloqueadas, ejecuciones pausadas en un límite de gasto, actualizaciones de Jira que no se pudieron sincronizar, hitos en pausa y tarjetas de misión que esperan tu decisión, agrupadas por proyecto.

Cada fila tiene un botón principal, como **Abrir revisión**, **Responder**, **Reanudar**, **Reintentar** o **Subir límite**. **Más acciones** ofrece **Posponer 1 hora**, **Posponer hasta mañana**, **Hecho**, **Marcar como leído** o **Marcar como no leído**, y silenciar el proyecto. Un elemento pospuesto o hecho vuelve solo si cambia su estado.

## Vigila todas las ejecuciones en el tablero en vivo {#live-board}

Abre el **Tablero en vivo** desde la barra de título o con **Cmd+Shift+B** (**Ctrl+Shift+B**). **Por estado** muestra **Requiere atención** (los mismos elementos y el mismo número que en Pendientes), **En curso** y **Terminado hoy**; **Por misión** agrupa las ejecuciones bajo la misión que las lanzó. Cada tarjeta muestra el estado de la ejecución, su paso, el motor, el tiempo transcurrido, el coste cuando se conoce y la misma acción principal que en Pendientes. El coste de una ejecución lleva **~** cuando es una estimación. Filtra por proyecto, tipo o motor. En la app nativa el tablero se abre en una ventana propia, así que puedes dejarlo en una segunda pantalla.

## Elige tus notificaciones {#attention}

Specrails te avisa cuando algo te necesita. Cómo lo hace depende de dónde estés:

- **Fuera de la app**: una notificación del sistema.
- **Dentro de la app, en otro sitio**: un aviso pequeño.
- **Ya lo estás viendo**: nada. Una ejecución atascada es la excepción: siempre te avisa.

En **Ajustes ▸ Notificaciones**, **Avisarme** activa o desactiva todo. En **Avisarme de**, elige qué quieres oír:

| Categoría | Te avisa cuando |
| --- | --- |
| **Preguntas y respuestas** | Un agente espera tu respuesta, o una misión ha respondido |
| **Revisiones listas** | Una entrega o una pull request espera tu decisión |
| **Fallos** | Una ejecución falló, quedó bloqueada o dejó de avanzar |
| **Límites de gasto** | Una ejecución se pausó en un límite de gasto o en el límite de uso del proveedor |
| **Trabajos terminados** | Un trabajo terminó mientras estabas fuera de la app |

También puedes añadir un sonido, ocultar la **Insignia del Dock** (cuántos elementos pendientes no has visto) o desactivar un proyecto. Los elementos de un proyecto silenciado siguen apareciendo en Pendientes.
