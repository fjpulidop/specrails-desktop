# Mira en qué gastas

Analíticas te muestra a dónde va tu gasto en IA y te deja ponerle límites.

## Lee la página Analíticas

La página **Analíticas** de un proyecto cuenta cada llamada de IA de ese proyecto: la construcción de Specs (el agente, el lector nuevo y el revisor), las misiones asociadas al proyecto y las explicaciones de código. Las misiones sin proyecto asociado solo se cuentan en la vista de todos los proyectos.

De arriba abajo encuentras:

- **Gasto**: el total del periodo, comparado con el anterior.
- **En qué se fue el dinero** y **Cronología diaria**.
- **Por proveedor** y **Modelos**.
- **Límites de gasto**.
- **Specs principales**: las más caras.
- **Todas las invocaciones**: cada llamada de IA, una por fila.

Filtra por periodo, categoría y motor en la parte superior. El menú de exportación descarga un resumen o todas las filas, en CSV o JSON, con los mismos filtros. Lo que ha gastado una Spec también aparece en su panel, frente a su propio límite. Para ver todos los proyectos juntos, elige **Analíticas de todos los proyectos** en la barra de título.

Con proyectos en un perfil en la nube, también puedes ver [lo que han gastado todos tus ordenadores](../cloud/2-several-computers.md#spending).

Un importe no disponible no significa una llamada gratis. El coste estimado (motores que no lo informan) se marca como tal, y cuando todos los motores están en un plan de suscripción, el total es una estimación de lo que costaría pagando por uso, no dinero cobrado. Las suscripciones de los proveedores y los cargos de herramientas externas son independientes de los registros propios de Specrails.

## Fija límites de gasto {#daily-budget}

Abre las **Analíticas** de un proyecto y ve a **Límites de gasto**. Fija límites **diarios, semanales y mensuales** para este proyecto y para toda la app. Siguen tu hora local. Deja un cuadro vacío para no poner límite. Se aplica el menor entre el del proyecto y el de toda la app. **Ajustes ▸ Avanzado** también muestra el límite diario de toda la app.

Los límites cuentan en [cada ordenador por separado](../cloud/2-several-computers.md#spending), también para un proyecto de un perfil en la nube.

Mientras un límite está agotado:

- Las Specs que se construyen solas esperan, y siguen por su cuenta cuando el límite se reinicia o lo subes.
- Lanzar una Spec para que se construya sola se rechaza.
- Construir en vivo continúa: estás ahí para verlo.

**Pendientes** muestra el límite alcanzado con **Subir límite**.

Cada Spec tiene además su propio límite de tiempo y de gasto, que se fija al lanzarla. Consulta [reglas y límites](../building/2-rules-and-limits.md).

**Proyección a fin de mes** y **¿Y si usaras otro modelo?** son estimaciones. En un plan de suscripción, el panel muestra turnos y límites del plan en lugar de dólares.

## Consulta los límites de tu proveedor

Los límites de tu proveedor son aparte, y cuenta todo lo que uses con esa cuenta, también fuera de Specrails. La barra de estado y **Ajustes ▸ Uso de suscripciones** muestran cada ventana de uso y cuándo se reinicia. Una Spec que se construye sola y alcanza uno se pausa y se reanuda cuando se reinicia. Consulta [proveedores de IA](../integrations/1-ai-providers.md).
