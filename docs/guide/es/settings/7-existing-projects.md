# Trabajar en un proyecto existente {#existing-projects}

Estas funciones ayudan a que las ejecuciones respeten un proyecto que ya existe: lo que una spec deja fuera, las preguntas que tiene el arquitecto antes de planificar, qué requisitos demuestra de verdad un test, cómo describir código antiguo antes de cambiarlo y las reglas que tu equipo ya tiene escritas. Si tu Specrails Core todavía no admite una de ellas, su interruptor está apagado y te pide [actualizar Core](5-updates.md).

## Fuera de alcance

Cada spec puede listar lo que deliberadamente **no** cambia. Quick y Explore la rellenan por ti; en la ventana de la spec aparece como **Fuera de alcance** bajo la descripción, un elemento por línea, y puedes editarla como cualquier otro campo. Los agentes la ven con la spec en cada lanzamiento.

## Preguntas del arquitecto en Jira

En **Ajustes del proyecto ▸ Reglas ▸ Anclaje en proyectos existentes**, activa **Publicar las aclaraciones del arquitecto en Jira**. Cuando una ejecución se detiene porque el arquitecto necesita una respuesta, o sigue adelante con suposiciones, Specrails las publica como un único comentario en la incidencia de Jira enlazada. Responde a ese comentario en Jira: la respuesta se añade a la spec como aclaración, y la siguiente ejecución de la spec la lee. Todavía puedes responder a una ejecución en pausa desde la app.

## Requisitos demostrados

Cuando un test nombra el requisito que demuestra (`[spec:<capability>/<requirement>]` en su título), la página de revisión muestra **Requisitos demostrados X/Y**: qué requisitos demuestra un test que pasa, cuáles todavía no tienen uno y cuáles tocó el propio cambio. Analíticas muestra lo mismo por loop. Para hacer fallar la CI cuando un requisito cambiado no tiene test, añade `specrails-core pipeline trace --check --tests-passed` después de tus tests.

La biblioteca de loops también ofrece **Barrido de drift**, un loop de solo lectura que compara lo que dice cada spec con lo que hace el código y lista cada contradicción. No cambia nada.

## Baseline al tocar

En el mismo sitio, activa **Baseline al tocar** para que un cambio que alcanza código que ninguna spec describe empiece describiéndolo: tests de cómo se comporta el código hoy, comprobados sobre el código sin cambiar, y una spec breve de lo que existe. La página de revisión muestra **Spec creada por donde pasa el trabajo** con el módulo, los requisitos y los tests, y su coste se muestra aparte del del cambio. Si esos tests fallan sobre el código sin cambiar, la ejecución se detiene antes de editar el módulo y lo dice.

## Reglas del proyecto {#project-rules}

**Ajustes del proyecto ▸ Reglas ▸ Reglas del proyecto** lista las comprobaciones que tu proyecto ya ejecuta (lint, comprobaciones de tipos, tests, CI) y cada regla escrita en archivos como `CLAUDE.md` o `AGENTS.md`, clasificadas en:

- **Aplicada**: una comprobación ya lo garantiza.
- **Automatizable**: una comprobación podría. **Crear spec** la convierte en una spec con un clic.
- **Solo humana**: alguien tiene que mirarlo. Aparecen en cada página de revisión bajo **Requiere ojo humano**.

Las reglas que Core todavía no pudo clasificar (por ejemplo justo después de añadir el proyecto, cuando el inventario se ejecuta sin conexión) aparecen como **Sin clasificar**; **Volver a inventariar** con un proveedor configurado las clasifica.

**Volver a inventariar** actualiza la lista. Cuando un proyecto todavía no tiene comandos de verificación, **Ajustes del proyecto ▸ Comandos de verificación** ofrece primero estas comprobaciones.
