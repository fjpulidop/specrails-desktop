# Mira en qué gastas

Analíticas te muestra a dónde va tu gasto en IA y te deja ponerle límites.

## Lee la página Analíticas

La página **Analíticas** de un proyecto cuenta cada llamada de IA de ese proyecto: rails, loops y trabajos, redacción de specs, resúmenes de archivos, análisis de fallos, y los turnos de misión e Intent asociados al proyecto. Las misiones sin proyecto asociado solo se cuentan en la vista de todos los proyectos. Cada llamada pertenece a una de cinco categorías que explican para qué se gastó: **Implementación**, **Misiones**, **Specs**, **Código** y **Soporte**.

De arriba abajo encuentras:

- **Gasto**: el total del periodo, comparado con el anterior.
- **En qué se fue el dinero** y **Cronología diaria**.
- **Por proveedor** y **Modelos**.
- **Presupuesto**.
- **Specs principales**: las más caras.
- **Todas las invocaciones**: cada llamada de IA, una por fila.
- **Más desgloses**: tiempo hasta la decisión, economía de los loops y otras comparaciones.

Filtra por periodo, categoría y motor en la parte superior. El menú de exportación descarga un resumen o todas las filas, en CSV o JSON, con los mismos filtros. El coste propio de una spec aparece bajo su título. Para ver todos los proyectos juntos, pulsa **Analíticas de todos los proyectos** en la barra de título.

## Compara cosas comparables

Mira el proveedor, el modelo, la duración, los tokens y el coste de la ejecución cuando estén disponibles. Un importe no disponible no significa una ejecución gratis. El coste estimado (motores que no lo informan) se marca como tal, y cuando todos los motores están en un plan de suscripción, el total es una estimación equivalente a la API, no dinero cobrado. Las suscripciones de los proveedores, los límites de cuenta y los cargos de herramientas externas son independientes del historial local de Specrails.

Compara ejecuciones con un alcance y unos criterios de aceptación parecidos. Incluye los reintentos y el trabajo de revisión: un primer intento barato puede acabar en un resultado final más caro. Las ejecuciones fallidas y abortadas quedan fuera de las medias de coste, pero cuentan en el total de ejecuciones y en la tasa de fallos.

## Fija límites de gasto {#daily-budget}

Abre las **Analíticas** de un proyecto y ve a **Presupuesto**. Puedes fijar:

- **Límites diarios, semanales y mensuales**, para este proyecto o para toda la app. Siguen tu hora local.
- **Un límite por ejecución.** Una ejecución se pausa y te pregunta cuando su propio coste alcanza esa cantidad.

Deja un cuadro vacío para no poner límite. Se aplica el menor entre el del proyecto y el de toda la app.

Cuando se alcanza un límite, la cola se pausa, los rails no se lanzan y un loop en marcha se detiene entre pasos. Entonces Pendientes te ofrece **Subir límite**. Un loop que solo espera al límite diario continúa solo al día siguiente.

El límite por ejecución se comprueba antes de cada paso de IA, así que un paso muy caro todavía puede superarlo. **Proyección a fin de mes** y **¿Y si usaras otro modelo?** son estimaciones. En un plan de suscripción, el panel muestra turnos y límites del plan en lugar de dólares.

## Consulta los límites de tu proveedor

Los límites de tu proveedor son aparte, y cuenta todo lo que uses con esa cuenta, también fuera de Specrails. La barra de estado y **Ajustes ▸ Uso de suscripciones** muestran cada ventana de uso y cuándo se reinicia. Consulta [proveedores de IA](../integrations/1-ai-providers.md).
