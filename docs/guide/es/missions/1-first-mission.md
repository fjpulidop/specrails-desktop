# Tu primera misión

Una misión es una conversación con un agente sobre tu proyecto. Di qué quieres conseguir; el agente mira el proyecto, acuerda contigo qué construir y se encarga de que se construya.

## Dale al agente un encargo útil

Elige primero el proyecto y luego describe el resultado. Por ejemplo: «Añade la recuperación de contraseña. Revisa la API y el frontend, y acuerda conmigo qué cuenta como terminado antes de construir nada». Menciona los límites, el comportamiento existente y cómo vas a juzgar el resultado.

El agente pregunta primero por los usuarios, los límites y cómo sabrás que funciona. Después te muestra una tarjeta de [Intent](6-intent-mode.md) para que la acuerdes. El chip **Partir de un problema** de la pantalla de inicio de la misión empieza esa entrevista.

En el cuadro de mensaje:

- **@** hace referencia a un proyecto, una spec o una misión. Si tu proyecto tiene varios repositorios, comprueba el nombre del repositorio cuando varios archivos se llamen igual.
- **#** hace referencia a un trabajo, una ejecución o un ID, y también a specs.
- **/** muestra las acciones del sitio donde estás.
- **+** adjunta archivos o una captura del navegador. No adjuntes nunca contraseñas ni claves.

## Elige qué puede hacer el agente {#permission-levels}

El cuadro de mensaje muestra el nivel de permiso de la misión. **Las misiones nuevas empiezan en Autónomo**, el nivel más alto, hasta que eliges otro.

| Nivel | Qué puede hacer el agente por sí solo |
| --- | --- |
| **Observa** | Solo leer. Nada cambia |
| **Edita** | Además, crear y editar cosas que puedes deshacer, como specs |
| **Opera** | Además, lanzar trabajo de IA, que cuesta dinero |
| **Autónomo** | Además, borrar cosas y detener procesos, que no puedes deshacer |

Haz clic en el nivel, o pulsa **Shift+Tab** en el cuadro de mensaje, para pasar al siguiente. Subir a Autónomo te pide confirmar con **Cambiar a Autónomo**; pulsa **Shift+Tab** otra vez para volver a **Observa** en su lugar. Puedes cambiarlo en cualquier momento, y el nivel que elijas pasa a ser el nivel inicial de tus próximas misiones.

Si el agente necesita más de lo que permite el nivel, te pide que lo subas. Sea cual sea el nivel, el agente escribe código solo en una [sesión de Intent](6-intent-mode.md) o en un rail, nunca directamente en la carpeta de tu proyecto.

## De la conversación al trabajo

Una vez acordado el intent, elige cómo seguir:

- **Explorar** lo construye con el agente en una sesión de Intent aislada.
- **Delegar** hace que el agente escriba la spec para que la revises, y un rail la construye. El agente te da una tarjeta de lanzamiento con el rail, el motor, el modelo y el loop ya rellenados; ajústala y pulsa **Lanzar**.

Sigue los pasos sobre el cuadro de mensaje. Cuando el trabajo está listo, aparece una tarjeta de entrega. Que el agente diga «hecho» no es el final: mira qué se comprobó y decide.

Mientras el agente trabaja, enviar un mensaje lo deja en cola para el siguiente turno. Para corregir al agente ahora, usa **Guiar** en el mensaje que espera. **Detener** termina el turno.

Siguiente: [guía a un agente en marcha](2-steering-and-receipts.md) y después [revisa la entrega](3-review-and-delivery.md).
