# Un proyecto, varios repositorios

Usa una spec compartida cuando una funcionalidad cruza los límites de un repositorio, como un endpoint de API y el cliente que lo consume.

## Define los límites

Añade los repositorios al mismo proyecto en **Ajustes del proyecto ▸ General ▸ Workspaces y carpetas de contexto del proyecto**, ponles nombre y elige la rama de integración de cada uno, por ejemplo `staging`. Los rails y misiones nuevos parten de ella, y **Integrar en local** fusiona en ella. Para publicar también el resultado, edita un repositorio y activa **Hacer push tras integrar en local**. En la spec, selecciona los repositorios afectados en **Workspaces de esta spec**. Una spec sin selección usa el repositorio principal. Un lanzamiento puede ampliar el alcance, pero no puede omitir un repositorio que sus specs necesitan.

Los worktrees de Git se preparan para los repositorios seleccionados antes de empezar la ejecución coordinada. Cada referencia a un archivo y cada entrega conserva la identidad de su repositorio. En ejecuciones con varios repositorios, los pasos de shell personalizados deben indicar un repositorio de forma explícita.

## Acepta el cambio completo

La tarjeta de entrega tiene una sección por cada repositorio. Revísalos e intégralos por separado. La spec compartida termina solo cuando se ha aceptado cada entrega necesaria, incluido un resultado explícito de «sin cambios». Una integración correcta queda registrada aunque falle otro repositorio; resuelve y reintenta la parte pendiente.

Git no puede convertir repositorios separados en una única transacción atómica. No des por hecho que un repositorio en verde significa que toda la funcionalidad está entregada.

Cambiar o desvincular un miembro se bloquea mientras haya specs o trabajo activo que lo referencien. Desvincular nunca borra archivos locales. Consulta las [decisiones de entrega](../missions/3-review-and-delivery.md).

## Con Intent

Un [Intent](../missions/6-intent-mode.md) también puede trabajar en varios repositorios, cada uno en su propio worktree y en la misma rama. Entregar genera una pull request por repositorio. Cada descripción lleva un bloque «Part of a multi-repository change» que enumera los repositorios hermanos con los enlaces a sus pull requests y «Merge after: …». Fusionar o publicar un repositorio antes de aquellos de los que depende se rechaza con **Primero mergea los PRs de los que depende**; aun así puedes forzarlo tras confirmar, con **Forzar de todos modos**.
