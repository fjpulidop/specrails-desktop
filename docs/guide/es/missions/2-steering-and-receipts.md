# Pon en cola, guía y entiende las comprobaciones

Puedes preparar el siguiente mensaje mientras un agente trabaja, o guiarlo al instante. Enviar un mensaje nunca detiene al agente.

## Poner en cola o guiar

Enviar durante una ejecución deja el mensaje en cola para el siguiente turno. Los mensajes pendientes ofrecen **Guiar**, borrar y **Editar**. Con el compositor vacío, **↑**/**↓** también recorre la cola para que puedas editar un mensaje en cola en su sitio; al borrar uno aparece **Deshacer** durante unos segundos. Editar usa el compositor, así que se pueden recuperar sus referencias, adjuntos y borrador. Cuando la entrega ya está en curso, esas acciones se desactivan para no cambiar una entrada que el agente puede haber recibido ya.

Con Claude y Codex, el agente recibe un mensaje guiado mientras trabaja. Otros motores lo reciben en el siguiente punto seguro, o al empezar el siguiente turno. Guiar no deshace lo que el agente ya ha hecho.

## Lee los acuses de entrega

| Icono | Significado |
| --- | --- |
| Una marca gris | **Enviado al agente**: preparando la entrega |
| Dos marcas grises | **Entregado al agente**: el mensaje llegó |
| Dos marcas verdes | **Leído por el agente**: el agente confirmó que leyó el mensaje |

Pasa el cursor sobre el acuse para ver su explicación. Que el modelo responda después no demuestra automáticamente que leyó una corrección. Una **Entrega no confirmada** no se reenvía en silencio; revisa el mensaje antes de decidir qué volver a enviar.

Usa **Detener** cuando quieras que el agente deje de trabajar.

Para limitar lo que el agente puede hacer por sí solo, cambia su [nivel de permiso](1-first-mission.md#permission-levels).

## Teclado y comandos

**Esc** interrumpe el turno en curso: un aviso ofrece **Deshacer** durante un instante, y un segundo **Esc** lo detiene al momento. **⌘↵** (Ctrl+Enter en Windows y Linux) envía aunque haya un menú abierto, y **⌘K** (Ctrl+K) devuelve el cursor al compositor.

Escribe **/** al principio del compositor para ver los comandos: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` y `/help`. Cualquier otro texto que empiece por **/** se envía al agente tal como lo escribiste. Escribe **@** para mencionar un archivo, una spec o una ejecución: `@spec:`, `@ejecución:` y `@archivo:` acotan la lista, y basta con que las letras vayan en orden (`@agcomp` encuentra `AgentComposer.tsx`).

Mientras el agente trabaja, cada llamada a una herramienta aparece como una fila con su duración; selecciónala para ver la entrada y la salida completas. Las ediciones de archivos muestran sus cambios en línea.
