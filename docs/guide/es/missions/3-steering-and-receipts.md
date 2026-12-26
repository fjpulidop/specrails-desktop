# Pon en cola, guía y lee los acuses

Puedes preparar el siguiente mensaje mientras un agente trabaja, o guiarlo al instante. Enviar un mensaje nunca detiene al agente.

## Poner en cola o guiar

En una misión de un proyecto, lo que escribes mientras el agente trabaja se suma a lo que está haciendo: lee tu mensaje en su siguiente paso, sin detenerse. Para dejar un mensaje para el siguiente turno, empiézalo con `/queue`. En una misión sin proyecto, lo que envías mientras el agente trabaja espera al siguiente turno.

Los mensajes que esperan ofrecen **Guiar**, borrar y **Editar**. Con el cuadro de mensaje vacío, **↑**/**↓** también recorre la cola para que puedas editar un mensaje en cola en su sitio; al borrar uno aparece **Deshacer** durante unos segundos. Cuando la entrega ya está en curso, esas acciones se desactivan para no cambiar una entrada que el agente puede haber recibido ya.

Con Claude y Codex, el agente recibe un mensaje guiado mientras trabaja. Otros motores lo reciben en el siguiente punto seguro, o al empezar el siguiente turno. Guiar no deshace lo que el agente ya ha hecho.

Escribir en la conversación de una Spec que se está construyendo sola la devuelve al modo en vivo: el agente te responde y deja de seguir por su cuenta. Consulta [en vivo o solo](../building/1-live-or-alone.md).

## Lee los acuses de entrega

| Icono | Significado |
| --- | --- |
| Una marca gris | **Enviado al agente**: preparando la entrega |
| Dos marcas grises | **Entregado al agente**: el mensaje llegó |
| Dos marcas verdes | **Leído por el agente**: el agente confirmó que leyó el mensaje |

Pasa el cursor sobre el acuse para ver su explicación. Que el modelo responda después no demuestra automáticamente que leyó una corrección. Una **Entrega no confirmada** no se reenvía en silencio; revisa el mensaje antes de decidir qué volver a enviar.

## Teclado y comandos

**Esc** interrumpe el turno en curso: un aviso ofrece **Deshacer** durante un instante, y un segundo **Esc** lo detiene al momento. **⌘↵** (Ctrl+Enter en Windows y Linux) envía aunque haya un menú abierto, y **⌘K** (Ctrl+K) devuelve el cursor al cuadro de mensaje.

Escribe **/** al principio del cuadro de mensaje para ver los comandos: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` y `/help`. Cualquier otro texto que empiece por **/** se envía al agente tal como lo escribiste. Escribe **@** para mencionar un archivo o una Spec: `@spec:` y `@file:` acotan la lista, y basta con que las letras vayan en orden (`@agcomp` encuentra `AgentComposer.tsx`).

Mientras el agente trabaja, lo que escribe aparece según lo escribe, y lo que hace entre un texto y otro ocupa una sola línea: qué ha leído, ejecutado y editado, y cuánto ha tardado. Ábrela para ver cada paso con su entrada y su salida. Las ediciones de archivos muestran ahí sus cambios.

Una respuesta larga que llega de una vez se queda en su primera línea, para que la leas desde el principio; **Ir al final** te lleva abajo. Si subes, la conversación se queda donde la dejaste. Las imágenes se ven en la conversación: las que adjuntas, en tu mensaje, y las que el agente enseña de los archivos de tu proyecto, en su respuesta. Haz clic en una para verla entera.
