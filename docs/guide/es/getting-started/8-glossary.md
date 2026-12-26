# Glosario {#glossary}

¿Vienes de Claude Code o Codex? Specrails mantiene tu forma de trabajar, una conversación con un agente sobre tu repositorio, y añade unas pocas palabras alrededor. Cada una corresponde a algo que ya conoces.

| Specrails | En tu CLI | Lo que añade Specrails |
| --- | --- | --- |
| Misión | Tu chat | Se guarda por proyecto, con su historial y las Specs que definió |
| Intent | Lo que le dices al agente antes de que empiece | Se pone por escrito en una tarjeta, con lo que será cierto cuando esté terminado, y se lee con ojos nuevos antes de construirlo |
| Spec | El prompt que pegarías | Guardada, con criterios que necesitan cada uno una prueba antes de la entrega |
| Rail | Una sesión que dejas en marcha | El agente construye una Spec solo, dentro de sus reglas, hasta entregarla |
| Cadena | Varias sesiones una detrás de otra | Specs construidas en orden en una rama, que terminan en una sola pull request |
| Tablero | Tu lista de incidencias | Cada Spec con su estado, y los rails que las construyen |
| [Perfil en la nube](../cloud/1-profiles.md) | Lo que copias a mano a tu otro ordenador | Los mismos proyectos, Specs y misiones en todos tus ordenadores, y en tu móvil |

## Misión {#mission}

Una misión es tu chat: una conversación con un agente, fijada a un proyecto, como en Claude Code o Codex. Eliges el proveedor, el modelo y el esfuerzo. El agente lee tu repositorio y responde con tus palabras. Una misión conserva todo su historial, así que puedes volver a ella. Consulta [tu primera misión](../missions/1-first-mission.md).

## Intent {#intent}

Un Intent es lo que quieres, puesto por escrito antes de construir nada: qué será cierto cuando esté terminado, cómo se comprueba cada cosa y qué se ha decidido por ti. El agente lo escribe después de mirar tu proyecto; tú respondes lo que solo tú puedes decidir y dices que sí una sola vez. Auto Check lo lee antes, para asegurarse de que lo podría construir alguien que nunca vio la conversación. Con tu sí pasa a ser una Spec. Consulta [del Intent a la Spec](../missions/2-from-intent-to-spec.md).

## Spec {#spec}

Una Spec es un Intent guardado: qué construir y por qué, nunca cómo. Sus criterios solo cambian mediante una enmienda. Mientras se construye va reuniendo decisiones, pruebas, verificaciones y revisiones, y su entrega termina en una pull request. Consulta [las Specs y el Tablero](../specs/1-specs-and-the-board.md).

## Rail {#rail}

Un rail es una Spec que se construye sola: el mismo agente y la misma conversación, sin nadie delante. Un supervisor mantiene al agente en marcha y le hace cumplir las reglas de la Spec: un límite de tiempo y de gasto, las comprobaciones del proyecto y algunas más. Puedes dejar varios rails trabajando por la noche y ver por la mañana lo que entregaron, desde la app o desde tu móvil. Escribe en su conversación y sigue en vivo, contigo. Consulta [en vivo o solo](../building/1-live-or-alone.md).

## Cadena {#chain}

Una cadena son varias Specs guardadas que se construyen una detrás de otra, en una rama, y terminan en una sola pull request. La siguiente empieza cuando la anterior está entregada y pasan sus comprobaciones. Consulta [cadenas](../building/4-chains.md).

## Tablero {#board}

El Tablero muestra tus Specs, cada una con su estado, y los rails que las construyen. Misión es para hablar; el Tablero, para verlo todo a la vez. Cambia entre ellos arriba en la barra lateral. Consulta [orientarte en la app](5-the-dashboard-tour.md).

## Qué aparece y cuándo {#interface-level}

Una instalación nueva empieza como un chat: una misión con tu repositorio, como en tu CLI. Lo demás aparece cuando resulta útil:

- **Specs**: en cuanto existe una Spec o una cadena de Specs.
- **Rails**: en cuanto una Spec se construye sola en un rail.
- **El Tablero**: con cualquiera de los dos.

Abrir cualquiera de ellos una vez lo deja visible. Para verlo todo ya, elige **Mostrar todo** al pie de la barra lateral, o **Ajustes ▸ Apariencia ▸ Interfaz ▸ Mostrar todo**. Una instalación que ya estaba en uso conserva la interfaz completa. Los clientes MCP pueden cambiar el mismo ajuste con `specrails_settings` (sección `interface`).

Las notas «¿Vienes de Claude Code o Codex?» aparecen una vez cada una, la primera vez que te encuentras con un concepto. **Volver a mostrar los consejos**, en los mismos ajustes, las recupera.
