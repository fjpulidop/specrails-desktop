# Las Specs y el Tablero {#specs-backlog}

Una Spec es el acuerdo de un cambio: el problema, el resultado y los criterios de aceptación. Las Specs de tu proyecto forman una sola lista, compartida por las misiones y el Tablero.

## De dónde sale una Spec

Toda Spec nace de una conversación. **Nueva Spec** en el Tablero (**⌘↵**) abre una misión nueva en el proyecto; el agente escribe el [Intent](../missions/2-from-intent-to-spec.md), y tu sí lo guarda. Un Intent que espera tu sí ya aparece en el Tablero.

## Su estado

Cada tarjeta muestra el estado de su Spec:

| Estado | Qué significa |
| --- | --- |
| **Intent** | Espera tu sí |
| **Guardada** | Lista para construir |
| **En construcción** | Un agente la construye contigo. La que construye solo muestra el estado de su [rail](../building/1-live-or-alone.md#rails-list), como **Trabajando sola** |
| **Parada** | Construida sola, se ha parado; la tarjeta dice qué regla la paró |
| **Entregada** | Su pull request está abierta |
| **Cerrada** | Su trabajo ya está dentro: la pull request se fusionó, o la cerraste tú |
| **Descartada** | Abandonada; se puede restaurar |

Una Spec de una [cadena](../building/4-chains.md) muestra su lugar en ella, como **2/3**. Elige un estado encima del tablero para ver solo esas Specs.

Una tarjeta sigue a su Spec. Mover una tarjeta a mano mueve su Spec solo donde tiene sentido: a descartada, o a cerrada cuando está entregada. Los demás movimientos se rechazan, porque una Spec cambia de estado a medida que se construye.

## Abre una Spec

Haz clic en una tarjeta para leer la Spec como un documento: el problema, el resultado y los criterios, las decisiones y enmiendas, la prueba de cada criterio, los hallazgos de la revisión, las reglas que tenía, su pull request y un enlace a su conversación. Consulta [por dentro de una Spec](2-inside-a-spec.md).

## Organiza el tablero

Busca por título, número o etiqueta, acota la lista con **Filtros** y guarda la disposición con **Vistas**.

Para actuar sobre varias Specs a la vez, selecciónalas con `x`, Ctrl/Cmd-clic o Shift-clic. Una barra te deja etiquetarlas, priorizarlas o eliminarlas.

## Eliminados recientemente {#recently-deleted}

Eliminar o reetiquetar una Spec ocurre al instante, sin confirmación. Durante unos segundos aparece un mensaje **Deshacer**, y **Cmd/Ctrl+Z** hace lo mismo.

Una Spec o misión eliminada se queda en **Ajustes del proyecto ▸ Eliminados recientemente** durante 30 días. Ahí puedes restaurarla o eliminarla para siempre. Si eliminas una Spec que se está construyendo, su construcción se para. Su cadena sigue sin ella, y vuelve a tenerla en su sitio si la restauras. Eliminar no es descartar: una Spec descartada sigue en el Tablero, con su trabajo.
