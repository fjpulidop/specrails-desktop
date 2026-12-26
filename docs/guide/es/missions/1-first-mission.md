# Tu primera misión

Una misión es una conversación con un agente sobre tu proyecto. Dices lo que quieres; el agente lee el proyecto, lo define contigo como una Spec y lo construye.

## Empieza una

Elige **Nueva misión**, o **Nueva Spec** en el Tablero: las dos abren una conversación en el proyecto. Antes de enviar, comprueba:

- **El proyecto** en el que trabaja el agente.
- **El agente**: Claude, Codex, Gemini, Kimi o un [motor local](../integrations/1-ai-providers.md), con su modelo y su esfuerzo. Cada misión guarda los suyos; puedes cambiarlos cuando quieras, y `/model` y `/effort` lo hacen desde el cuadro de mensaje.

## Dale al agente un encargo útil

Describe el resultado, no la solución. Por ejemplo: «Los usuarios que olvidan su contraseña no pueden volver a entrar. Quiero que lo resuelvan ellos solos, sin tener que escribirnos». Menciona los límites, el comportamiento existente y cómo vas a juzgar el resultado.

En el cuadro de mensaje:

- **@** hace referencia a un archivo o a una Spec; `@spec:` y `@file:` acotan la lista. Si tu proyecto tiene varios repositorios, comprueba el nombre del repositorio cuando varios archivos se llamen igual.
- **/** muestra los comandos: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` y `/help`.
- **+** adjunta archivos o una captura del navegador. No adjuntes nunca contraseñas ni claves.

## De la conversación a la Spec

Mientras defines qué construir, el agente solo lee: puede mirar tu código pero no cambiarlo. Cuando sabe lo suficiente, te enseña un **Intent** en una tarjeta: qué será cierto cuando esté terminado, qué te toca decidir y qué hará si no dices nada. Cambias lo que quieras y dices que sí una sola vez. Consulta [del Intent a la Spec](2-from-intent-to-spec.md).

Tu sí lo guarda como Spec y hace que se construya. **Construir ahora** lo hace en esta misma conversación, contigo; **Que se construya solo** lo deja en un rail, y tú sigues aquí con otra cosa. Consulta [en vivo o solo](../building/1-live-or-alone.md).

## Mientras el agente trabaja

En una misión de un proyecto, el mensaje que envías mientras el agente trabaja le llega en su siguiente paso. Para dejar uno para el siguiente turno, empiézalo con `/queue`. **Esc** interrumpe el turno. Consulta [poner en cola y guiar](3-steering-and-receipts.md).

**Plan** muestra la lista de tareas del agente a medida que avanza. Lo que el agente escribe aparece según lo escribe, y lo que hace entre un texto y otro ocupa una sola línea que puedes abrir.

Siguiente: [del Intent a la Spec](2-from-intent-to-spec.md).
