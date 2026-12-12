# Glosario {#glossary}

¿Vienes de Claude Code o Codex? Specrails mantiene tu forma de trabajar, una conversación con un agente sobre tu repositorio, y añade unas pocas palabras alrededor. Cada una corresponde a algo que ya conoces.

| Specrails | En tu CLI | Lo que añade Specrails |
| --- | --- | --- |
| Misión | Tu chat | Se guarda por proyecto, con su historial, sus recibos y el trabajo que lanzó |
| Intent | Una sesión en su propia rama | Su propio worktree y, al entregarlo, una comprobación y una pull request |
| Spec | El prompt que pegarías | Por escrito, con criterios de aceptación que se comprueban |
| Rail | Un script que lleva una sesión por ti | Construye y entrega una spec, en paralelo con otros rails |
| Loop | Los pasos de ese script | Recetas reutilizables: planificar, construir, comprobar, revisar |
| Tablero | Tu lista de incidencias | Specs y rails lado a lado, con el trabajo que avanza en ellos |

## Misión {#mission}

Una misión es tu chat: una conversación con un agente, fijada a un proyecto, como en Claude Code o Codex. El agente lee tu repositorio y responde con tus palabras. Una misión conserva todo su historial, así que puedes volver a ella, y muestra en el mismo sitio el trabajo que lanzó (ejecuciones, entregas, procesos).

## Intent {#intent}

Un Intent es una sesión de Claude Code o Codex en su propio worktree que Specrails puede verificar y entregar. Construís el cambio juntos en el chat mientras tu rama sigue intacta. Cuando te convence, **Entregar** convierte lo construido en una spec, lo comprueba y prepara una pull request.

Antes de cualquier spec, el agente acuerda contigo un *intent*: una tarjeta breve con el problema, el resultado y cómo sabrás que ha funcionado. Desde esa tarjeta eliges **Explorar** (una sesión Intent) o **Delegar** (el agente escribe la spec y un rail la construye). Consulta [el modo Intent](../missions/6-intent-mode.md).

## Spec {#spec}

Una spec es el encargo escrito de un cambio: un título, qué y por qué, y criterios de aceptación. Piensa en el prompt que pegarías en una sesión, guardado, versionado y comprobable. Los rails construyen specs y comprueban el resultado con sus criterios. Consulta [specs y el backlog](../specs/1-specs-and-the-backlog.md).

## Rail {#rail}

Un rail es un pipeline reutilizable que construye y entrega una spec. Ejecuta un loop en un worktree aislado y termina en una pull request o en un merge local que decides tú. Varios rails avanzan en paralelo, cada uno en su propia copia del repositorio, así que puedes dejar trabajo en marcha por la noche y revisarlo por la mañana, desde la app o desde tu móvil. Consulta [rails y Trabajos](../pipeline/1-rails-and-jobs.md).

## Loop {#loop}

Un loop es la receta que sigue un rail, paso a paso: por ejemplo planificar, construir, comprobar y revisar. Es lo que, si no, escribirías en una sesión prompt a prompt. Usa los loops integrados o crea los tuyos en **Loops**. Consulta [el Loop Builder](../pipeline/5-the-loop-builder.md).

## Tablero {#board}

El Tablero muestra tus specs y rails lado a lado, como una lista de incidencias que además hace el trabajo. Misión es para hablar; el Tablero, para verlo todo a la vez. Cambia entre ellos arriba en la barra lateral. Consulta [Misión y Tablero](5-the-dashboard-tour.md).

## Qué aparece y cuándo {#interface-level}

Una instalación nueva empieza como un chat: una misión con tu repositorio, como en tu CLI. Lo demás aparece cuando resulta útil:

- **Specs y el Tablero**: en cuanto existe una spec (la escribe el agente o tu repositorio ya las tiene).
- **Rails y Trabajos**: en cuanto una spec está en un rail o algo se ha ejecutado.
- **Intent**: la primera vez que el agente te lo ofrece, normalmente cuando pides un cambio que quieres construir aislado o en paralelo.
- **Loops**: en cuanto creas un loop o se ha ejecutado alguno.

Abrir cualquiera de ellos una vez lo deja visible. Para verlo todo ya, elige **Mostrar todo** al pie de la barra lateral, o **Ajustes ▸ Apariencia ▸ Interfaz ▸ Mostrar todo**. Una instalación que ya estaba en uso conserva la interfaz completa. Los clientes MCP pueden cambiar el mismo ajuste con `specrails_settings` (sección `interface`).

Las notas «¿Vienes de Claude Code o Codex?» aparecen una vez cada una, la primera vez que te encuentras con un concepto. **Volver a mostrar los consejos**, en los mismos ajustes, las recupera.
