# Por dentro de una Spec

Una Spec guardada conserva lo acordado y, mientras se construye, todo lo que le ha pasado. Nada anterior se reescribe: los hechos nuevos se añaden.

## Qué contiene

- **Lo acordado**: título, resultado, criterios y cómo se comprueba cada uno, tus respuestas, lo que se decidió al definirla, problema, restricciones, lo que queda fuera de alcance y, con varios repositorios, dónde se construye. Si dijiste que sí en la conversación, también tus palabras. Consulta [del Intent a la Spec](../missions/2-from-intent-to-spec.md).
- **Decisiones**: lo que el agente resolvió y la Spec no decía, cada una con su motivo (`D1`, `D2`…). Cuando una sustituye a otra anterior, la anterior se queda tachada, junto a la que la sustituyó.
- **Enmiendas**: un criterio añadido, cambiado o retirado, con su motivo. Lo que pides tú entra al momento, con tus palabras. Lo que propone el agente en vivo espera a que lo aceptes o lo rechaces; solo, aplica la enmienda y la deja registrada.
- **Pruebas**: cómo se demuestra cada criterio, con un test o alguna evidencia, o con una nota para que lo juzgues tú.
- **Verificaciones y revisiones**: la última vez que se pasaron las comprobaciones del proyecto y cada hallazgo de las revisiones.
- **Las reglas** con las que se construye, y lo que lleva trabajado y gastado.
- **La entrega**: su pull request, o la rama local.

## El panel de la Spec

En la conversación que la construye, la fila de encima del cuadro de mensaje abre el **panel de la Spec**: la misma imagen que ve el agente.

- Cada criterio y cómo está: **Sin prueba**, **Con prueba**, **Verificado sobre el contenido actual**, **A tu juicio**, o **Retirado** por una enmienda.
- **Qué falta para entregar**: criterios sin prueba, enmiendas que te esperan, hallazgos que bloquean, contenido sin verificar o sin revisar.
- **Última verificación**, **Revisión**, **Decisiones y enmiendas**, **Reglas y límite** y **Lo que hizo el supervisor**.
- **Te toca a ti**, arriba: una fila por cada cosa que tienes que decidir.

## Qué puedes hacer con ella

**Más acciones** en el panel o en su documento:

| Acción | Qué hace |
| --- | --- |
| **Abrir su conversación** | Va a la misión que la construye |
| **Cambiar sus reglas** | El límite y las demás [reglas](../building/2-rules-and-limits.md) de esta Spec |
| **Añadir a una cadena…** | La construye después de otras, en la misma rama. Consulta [cadenas](../building/4-chains.md) |
| **Cerrarla** | Su trabajo ya está dentro: no le pasará nada más |
| **Retirar la entrega** | Cierra su pull request. El trabajo se queda y la Spec espera, parada |
| **Descartar** | Abandona la Spec. Su trabajo se queda donde está, y se puede restaurar |
| **Restaurar** | Recupera una Spec descartada |

Una Spec entregada ofrece **Fusionar** cuando GitHub deja entrar su pull request, y se cierra en cuanto se fusiona; si algo la frena, puedes pedirle a su agente que lo arregle. Consulta [fusionar](../building/3-verification-review-and-delivery.md#merging).

Un día después de cerrar o descartar una Spec, su copia de trabajo se quita del disco; antes, lo que no se haya confirmado se aparta en una rama. Restaurar la Spec y volver a construirla la monta de nuevo. Consulta [copias de trabajo y puertos](../building/5-checkouts-and-ports.md).

## Su historial

Al final del panel, **Historial** muestra lo que ha cambiado en la Spec, lo más reciente primero: quién lo hizo, desde dónde, en cuál de tus ordenadores y qué. Empieza en el primer cambio hecho con esta versión de Specrails.

**Ver esta versión** enseña lo que decía la Spec entonces junto a lo que dice ahora. **Recuperarla** hace un cambio nuevo, tuyo, y no se pierde nada: un Intent vuelve entero; una Spec guardada, solo en sus criterios, y no mientras se construye. Cómo fue el trabajo (estado, pruebas, revisiones, reglas, entrega) no vuelve nunca. **Hacer un Intent nuevo** empieza otro a partir de esa versión; es lo que ofrece una Spec cerrada o descartada.

Si se pegó algo por error, **Olvidar esta versión** borra lo que decía, y **Borrar el historial** lo borra todo. Una enmienda conserva el texto al que sustituyó, y eso es parte de la Spec, no de su historial.

En un [perfil en la nube](../cloud/2-several-computers.md), ese borrado no llega a una copia que otro ordenador ya haya descargado y no actualice nunca: si había una contraseña, cámbiala.

## Dónde se guarda

Cada Spec es una carpeta bajo `~/.specrails/projects/<project>/specs/`, con su Markdown y sus evidencias. No está en tu repositorio. Consulta [dónde viven tus datos](../settings/4-where-your-data-lives.md).
