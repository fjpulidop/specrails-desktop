# Intent: di el problema, no la solución {#intent-mode}

**Intent** es cómo empieza el trabajo en Specrails. Describes el problema y el resultado que quieres; Specrails deduce la spec a partir de ello y tú la revisas.

## El intent

Un intent tiene seis partes, y ninguna es la solución:

| Parte | Qué va en ella |
| --- | --- |
| **Problema** | Qué falla hoy, para quién y cuándo duele |
| **Resultado buscado** | Qué es cierto una vez resuelto |
| **Cómo lo sabremos** | Señales que puedes observar; se convierten en criterios de aceptación |
| **A quién y a qué afecta** | Personas, pantallas o sistemas |
| **Restricciones** | Límites que debe respetar cualquier solución |
| **Preguntas abiertas** | Lo que todavía nadie sabe |

Si nombras una solución («añade una caché Redis»), el intent conserva para qué sirve («la API responde en menos de 200 ms»). Tu solución pasa a ser una restricción si la exiges, o una pregunta abierta si es solo una opción.

## De dónde viene un intent

- **En una misión.** El agente te entrevista y muestra una tarjeta de **Intent**. Si tu petición puede leerse de dos maneras, elige una con **Responder con esto**. Responde a cada pregunta abierta de la tarjeta con **Responder aquí** y luego envía todas las respuestas juntas con el botón de abajo. Una vez acordado, la tarjeta dice **Acordado**. Para saltarte este paso en una misión, envía `#noframe`; `#frame` lo recupera.
- **En Añadir spec.** Describe el problema y pulsa **Escribir el intent y una spec**.
- **En cualquier spec.** El intent está sobre la descripción; una spec sin él ofrece **Añadir intent**.

Todos los agentes que trabajan en la spec leen primero el intent.

## Explorar o Delegar

Un intent acordado ofrece dos formas de seguir:

- **Explorar** lo construye junto con un agente, y la spec sale de lo que construiste. Úsalo cuando la forma aún no está clara, o cuando necesitas verlo.
- **Delegar** hace que el agente escriba la spec para que la revises, y un rail la construye con [Implement](../pipeline/1-rails-and-jobs.md). Úsalo cuando ya sabes lo que quieres.

## Inicia una sesión de Intent

Pulsa **Explorar** y luego **Empezar a explorar**. Specrails hace una copia separada del proyecto en su propia rama, donde el agente puede escribir código. Tu rama principal no se toca. En el tablero aparece una spec con la etiqueta **En Intent**; haz clic en la etiqueta para volver a la misión.

También puedes explorar una spec que ya existe: elige **Explorar con el agente** en su menú. Cuando se entrega, la spec se reescribe a partir de lo construido y su texto original se conserva como comentario.

## Mantén el control mientras construyes

Una barra sobre el cuadro de mensaje muestra el estado del Intent. Ábrela para ver la rama, los archivos cambiados y el coste real hasta ahora.

- **Ver cambios** lista cada archivo cambiado.
- **Pausar Intent** detiene al agente y lo conserva todo. **Reanudar Intent** continúa, incluso tras reiniciar la app.
- **Descartar** borra la copia, su rama y la spec creada para ella, tras tu confirmación. Una spec que existía antes vuelve a como estaba.
- **Escribe en cualquier momento** para interrumpir al agente y redirigirlo.
- **Vista previa** abre tu app cuando el agente la ha iniciado. Pídele que la inicie si no lo ha ofrecido.

Si la copia del Intent desaparece, la barra dice que necesita revisión. **Cerrar este Intent** sale de Intent y conserva su rama.

Una misión tiene un Intent a la vez. Fuera de Intent, el agente de una misión no escribe en tu código.

## Trabaja en varios repositorios

Un Intent puede cambiar varios repositorios. La tarjeta los nombra, y el agente puede añadir otro cuando lo necesita. Cada repositorio tiene su propia copia, todas con el mismo nombre de rama, y su propia pull request al entregar. Si uno depende de otro, Specrails registra el orden en que fusionarlos.

Consulta [un proyecto, varios repositorios](../getting-started/6-multiple-repositories.md).

## Entregar {#intent-hand-off}

Cuando el resultado te convence, pulsa **Entregar**. Está disponible cuando al menos un archivo ha cambiado. La tarjeta **Convierte este Intent en un PR revisado** se abre con un rail, un motor y un modelo ya elegidos; **Cambiar cómo** te deja elegir otros. Pulsa **Lanzar**, o **Todavía no** para volver.

Entonces el rail:

1. Escribe la spec a partir de lo que construiste.
2. Ejecuta las comprobaciones del proyecto.
3. Revisa el cambio y corrige lo que informaron las comprobaciones o el revisor.
4. Archiva la spec terminada y prepara la entrega.

El resultado aparece en la misión como una entrega que [revisar](3-review-and-delivery.md). Con varios repositorios hay una entrega y una pull request por cada uno.

Si se detiene antes de la entrega, tu trabajo está a salvo. Usa **Volver a Intent** para continuar con el agente, que recibe lo que salió mal, o **Relanzar** para intentarlo de nuevo. La ejecución también puede [preguntarte algo](3-review-and-delivery.md#run-questions), por ejemplo si conservar un cambio que nadie pidió.

## Comprobaciones antes de la revisión {#checks}

El cambio llega al revisor solo cuando las comprobaciones pasan. Specrails ejecuta los comandos de **Ajustes del proyecto ▸ Comandos de verificación** o, si no hay ninguno, las comprobaciones que encuentra en el repositorio, más las que propone el propio cambio.

Si una comprobación no puede ejecutarse en este ordenador (falta una herramienta, o un registro privado rechaza el acceso), la ejecución se detiene o te pregunta qué hacer. Si tu CI ejecuta esa comprobación, abre **Cambiar cómo** antes de lanzar y activa **Dejar la verificación a la CI si una comprobación no puede ejecutarse aquí**. Entonces la ejecución continúa, el paquete y la pull request dicen que está **Sin verificar en local**, y debes comprobar la CI antes de fusionar. Las comprobaciones que sí pueden ejecutarse siguen teniendo que pasar.

## Jira

Un intent nunca se envía a Jira, y nada llega a Jira mientras exploras. En un proyecto conectado a [Jira](../integrations/3-jira-integration.md), la incidencia se crea cuando la entrega llega a revisión.

## Si no puedes empezar

Si **Empezar a explorar** está desactivado, la tarjeta dice qué falta. Actualiza Specrails Core en **Ajustes ▸ Actualizaciones** si pide uno más reciente.
