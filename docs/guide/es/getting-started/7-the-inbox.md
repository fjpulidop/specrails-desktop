# Pendientes {#inbox}

El botón **Pendientes** de la barra de título (**Cmd+Shift+I**, **Ctrl+Alt+I** en Windows y Linux) abre **Pendientes**: todo lo que, en cualquier proyecto, espera por ti. Nada de lo que hay ahí avanza hasta que respondes.

## Qué lista

| Elemento | Qué espera de ti |
| --- | --- |
| **Un Intent espera tu palabra**, **Una pregunta te espera** | Un Intent, o un plan entero, está leído y espera tu sí, o una respuesta que solo tú puedes dar |
| **Spec parada** | Una Spec construida sola se ha parado y dice qué regla la paró. Retómala en vivo, relánzala con más margen o descártala |
| **Piden cambiar un criterio** | El agente pide añadir, cambiar o retirar un criterio. Acéptalo o recházalo |
| **Listo: espera tu palabra** | Una Spec construida en vivo pasó todas las comprobaciones y espera tu visto bueno para entregarse |
| **Hallazgos de la revisión aún lo bloquean** | Las revisiones se agotaron con hallazgos que bloquean. Entrega con los hallazgos a la vista, o sigue trabajando |
| **Cadena a la espera de una Spec parada**, **Cadena retenida** | Una [cadena](../building/4-chains.md) no puede seguir hasta que actúes |
| **Ya no la construye nadie** | El ordenador que estaba construyendo una Spec o una cadena ya no es uno de los tuyos. Puedes [seguir con ella en este](../cloud/2-several-computers.md#continue-here) |
| Un límite de gasto alcanzado | Los rails esperan hasta que el límite se renueve o lo subas. Consulta [límites de gasto](../insights/1-spend-and-limits.md#daily-budget) |
| **Falta iniciar sesión**, **El agente no deja de fallar**, **Git te necesita** | Las Specs que se construyen solas necesitan un agente, o Git, y solo tú puedes arreglarlo. La fila dice qué hacer y vale por todas: hazlo, pulsa **Reintentar** y [siguen](../building/1-live-or-alone.md#waits) |
| **Falló la sincronización con Jira** | El movimiento de una Spec no pudo llegar a su incidencia de Jira. Consulta [Jira](../integrations/3-jira-integration.md) |
| **Espera tu respuesta** | Una misión te pregunta algo, o espera a que vuelva su conexión |

Los elementos se agrupan por proyecto. Cada fila tiene un botón principal, como **Abrir Spec**, **Abrir cadena**, **Abrir misión**, **Reintentar** o **Subir límite**. **Más acciones** ofrece **Posponer 1 hora**, **Posponer hasta mañana**, **Hecho**, **Marcar como leído** o **Marcar como no leído**, y silenciar el proyecto. Un elemento pospuesto o hecho vuelve solo si cambia su estado.

Lo que te espera en otro de tus ordenadores no aparece aquí: se ve en su Spec o en su misión. Consulta [trabajar desde varios ordenadores](../cloud/2-several-computers.md).

Los mismos elementos llegan a tu móvil en [Companion](../integrations/4-mobile-companion.md) y a cualquier asistente conectado por [MCP](../integrations/5-mcp-server.md).

Con Companion cerrada, tu móvil también puede avisarte de lo que te necesita [a través de la nube](../cloud/4-phone-and-notices.md#notices).

## Elige tus notificaciones {#attention}

Specrails te avisa cuando algo te necesita. Cómo lo hace depende de dónde estés:

- **Fuera de la app**: una notificación del sistema.
- **Dentro de la app, en otro sitio**: un aviso pequeño.
- **Ya lo estás viendo**: nada.

En **Ajustes ▸ Notificaciones**, **Avisarme** activa o desactiva todo. En **Avisarme de**, elige de qué quieres enterarte: preguntas y respuestas, revisiones listas (una entrega que te espera), fallos (una Spec que se ha parado o no puede seguir sin ti), límites de gasto y trabajo terminado mientras estás fuera.

También puedes añadir un sonido, ocultar la **Insignia del Dock** (cuántos elementos de Pendientes no has visto) o desactivar un proyecto. Los elementos de un proyecto silenciado siguen apareciendo en Pendientes.
