# Crea una spec con Quick o Sin formato

Quick convierte una petición clara en una spec que puedes revisar. Sin formato guarda exactamente lo que escribes, sin usar IA. Si conoces el problema pero no la solución, usa [Intent](../missions/6-intent-mode.md), el modo en que se abre **Nueva spec**.

## Quick: deja que la IA la escriba

1. Pulsa **Nueva spec** y elige **Quick**.
2. Di quién necesita el cambio, qué debe ocurrir y cómo lo vas a comprobar. Adjunta maquetas o documentos, o usa **Desde una web** para capturar parte de una página web.
3. En un proyecto con varios repositorios, elige cuáles cambia.
4. Pulsa **Generar spec**. Un mensaje muestra el tiempo; **Ver** abre la spec cuando está lista.

La línea **Contexto:** muestra cuánto de tu proyecto lee la IA antes de escribir. Ábrela para mover el [control deslizante de contexto](3-add-spec-explore-mode.md#context-scope): más contexto tarda más y cuesta más, pero la spec se ajusta mejor a tu código.

Dentro, **Ajuste fino** tiene **Enriquecer con Contract Layer**, que añade los nombres, datos y archivos exactos que debe usar el cambio. Consulta [la Contract Layer](4-drafts-and-contract-layer.md).

Lee el resultado antes de lanzarlo. Corrige todo lo que la IA haya supuesto.

## Sin formato: escríbela tú

Elige **Sin formato**, escribe o pega la spec, fija el título, la prioridad y las etiquetas, y pulsa **Crear**. No se ejecuta ninguna IA. Puedes añadir un intent más tarde desde la spec.

## Guardar no lanza nada

La spec va al backlog. Para construirla, ponla en [un rail](../pipeline/1-rails-and-jobs.md). Si quedan decisiones por tomar, continúa en [Explore](3-add-spec-explore-mode.md).
