# Conoce los roles de los agentes {#agents}

Cuando un rail ejecuta Implement, el trabajo se reparte entre agentes especializados. Cada uno tiene una sola tarea, así que puedes ver dónde se planificó, se construyó y se comprobó un cambio.

## Quién hace qué

| Rol | Qué hace |
| --- | --- |
| **Arquitecto** (`sr-architect`) | Lee la spec y tu código, y planifica el cambio |
| **Desarrollador** (`sr-developer`) | Escribe el código y los tests |
| **Revisor** (`sr-reviewer`) | Comprueba el resultado con la spec y puede devolverlo |

El agente con el que hablas en una misión es otro distinto. Explora, crea specs y lanza ejecuciones; estos tres trabajan dentro de una ejecución.

Todos los roles reciben primero el [intent](../missions/6-intent-mode.md) de la spec: por qué se quiere el cambio y qué debe conseguir.

## Abre la página Agentes

La página Agentes pertenece a un proyecto y no tiene un botón propio:

1. Cambia a **Tablero** y elige el proyecto.
2. Pulsa **Cmd+4** (**Ctrl+4** en Windows y Linux).

Tiene tres pestañas:

- **Perfiles**: guarda qué modelos usa cada rol. Consulta los [perfiles](2-profiles-and-the-balanced-default.md).
- **Uso**: cómo fueron los trabajos de cada perfil.
- **Catálogo**: lee los tres roles y añade [agentes personalizados](4-custom-agents-catalog.md).

No necesitas esta página para trabajar con Specrails. Los roles vienen incluidos en la app y no hay que configurarlos.

## Comprueba el resultado, no la etiqueta

El nombre de un rol no demuestra que su trabajo fuera bueno. Abre el [trabajo](../pipeline/2-the-job-detail-view.md) para ver cada paso, las comprobaciones que se ejecutaron y lo que encontró el revisor.
