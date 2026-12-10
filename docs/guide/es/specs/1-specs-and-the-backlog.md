# Specs y el backlog compartido {#specs-backlog}

Una spec es el acuerdo de un cambio: qué debe ocurrir, dónde termina y cómo lo comprobarás. Las specs de tu proyecto forman un único backlog, compartido por las misiones y el Tablero.

## Escribe una spec útil

Describe el problema, el comportamiento que esperas, los criterios de aceptación y los límites. Da ejemplos y di qué pasa cuando algo sale mal. Enumera lo que la spec deja **Fuera de alcance**, para que el agente no añada ideas cercanas.

Cada criterio debe ser algo que puedas ver o probar.

## Crea una

Pulsa **Nueva spec**. La ventana se abre en **Intent**: describe el problema y Specrails escribe el [intent](../missions/6-intent-mode.md) y la spec para que las revises. Los otros modos:

- [Quick](2-add-spec-quick-mode.md), para una petición clara.
- [Explore](3-add-spec-explore-mode.md), para resolverla en una conversación.
- Sin formato, para escribir tú mismo la spec sin IA.

## Organiza el tablero

Una spec está en **Borrador**, **Por hacer**, **En curso**, **En revisión**, **Hecho** o **Cancelado**, y tiene una prioridad de **Crítica** a **Baja**. Elige un estado sobre el tablero para ver solo esas specs; **Activas** muestra todo lo que sigue en movimiento y **Todas** muestra todas.

Busca con `/`, acota la lista con **Filtros** y guarda la disposición con **Vistas**.

Arrastra una tarjeta para moverla a otro estado o rail. Con el teclado, pulsa `M` en una tarjeta enfocada y elige a dónde va.

Para trabajar con varias specs a la vez, selecciónalas con `x`, Ctrl/Cmd+clic o Mayús+clic. Una barra te deja moverlas, etiquetarlas, priorizarlas, ponerlas en un rail, lanzarlas o borrarlas. **Lanzar selección** da a cada spec su propio rail libre.

## Triaje: tamaño, riesgo y loop {#triage}

Specrails estima cada spec nueva o editada que esté en **Borrador** o **Por hacer**. La etiqueta de la tarjeta muestra el tamaño (de XS a XL), el loop recomendado y lo seguro que está. Pasa el cursor sobre ella para leer por qué, si el cambio toca APIs públicas, datos o seguridad, y qué archivos probablemente cambiará. **Recalcular** repite la estimación; pasa el cursor sobre una tarjeta sin etiqueta y pulsa **Triaje**.

Un rail sin loop elegido empieza con el recomendado. Siempre puedes elegir otro.

## Itera con anexos

Cuando una spec ya tiene trabajo detrás y quieres más, usa **Añadir anexo** en lugar de reescribir la descripción. Es una nota corta de un tipo: petición de cambio, comentario de revisión, aclaración o restricción. Los anexos abiertos acompañan al siguiente lanzamiento de la spec, y el paquete de revisión dice si se aplicó cada uno.

## La cronología de la spec {#spec-timeline}

Abre una spec y pulsa **Cronología** para leer toda su historia: ediciones, anexos, misiones, ejecuciones, pull requests y revisiones, cada una con un enlace al lugar donde ocurrió. El coste aparece junto a lo que lo gastó; los importes estimados se marcan con «est.».

**Exportar traspaso** guarda esa historia como Markdown o HTML, o copia la descripción de una pull request. Todo lo que parece un secreto se oculta antes.

## Eliminados recientemente {#recently-deleted}

Borrar, mover o reetiquetar una spec ocurre al instante, sin confirmación. Aparece un mensaje de **Deshacer** durante unos segundos, y **Cmd/Ctrl+Z** hace lo mismo.

Una spec o una misión borrada permanece en **Ajustes del proyecto ▸ Eliminados recientemente** durante 30 días. Ahí puedes restaurarla o borrarla definitivamente.

## Varios repositorios

Una spec que cambia varios repositorios sigue siendo una sola spec, con esos repositorios seleccionados. Sin selección, usa el repositorio principal. Consulta [un proyecto, varios repositorios](../getting-started/6-multiple-repositories.md).
