# La política de seguridad de los agentes

Los agentes de rails, loops, sesiones Intent y misiones trabajan sin preguntarte antes de cada comando. Algunas acciones son demasiado arriesgadas para dejarlas en sus manos, así que Specrails comprueba cada llamada a herramienta de un agente de Claude contra una breve lista de denegación antes de ejecutarla.

## Qué se bloquea

| Bloqueado | Por qué |
| --- | --- |
| Push forzado (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Reescribe el historial compartido |
| Push a la rama de integración | El trabajo solo llega a ella mediante una pull request que fusiona una persona |
| Borrar una rama remota, o ramas protegidas y ramas ajenas a la ejecución | Las ramas se limpian con la entrega |
| `git reset --hard` fuera de la rama propia de la ejecución | Puede destruir el trabajo de otra persona |
| Fusionar una pull request | Tú decides qué se fusiona |
| Borrados recursivos fuera del worktree y las carpetas temporales de la ejecución, o con un destino que no se puede conocer | Solo se pueden borrar los archivos propios de la ejecución |
| Leer o escribir credenciales como `~/.ssh`, `~/.aws`, llaveros y el almacén de secretos de Specrails | Los agentes nunca necesitan tus claves |
| Modificar los archivos de la propia política | Para que un agente no pueda desactivarla |

Todo lo demás se ejecuta como siempre.

## Qué ves

El agente recibe el motivo y continúa sin esa acción, o explica lo que necesita. El log de la ejecución o la misión muestra una fila **Bloqueado por la política de Specrails** con la regla y el motivo, y la auditoría de acciones de los agentes registra cada denegación.

## Dónde se aplica

- Rails, loops y sesiones Intent aislados, cada uno en su propio worktree, y misiones.
- Solo agentes de Claude. En las ejecuciones de Codex, Specrails sigue comprobando la rama y la entrega después de cada turno.
- macOS y Linux; la política aún no se instala en Windows.
- No cubre las ejecuciones que trabajan directamente en la carpeta del proyecto en lugar de en un worktree.

Es una barandilla, no un sandbox: detiene los comandos destructivos habituales, pero no hace seguro a un agente hostil. Si la propia comprobación falla, una llamada que se parezca a algo de la lista se sigue bloqueando; las demás siguen adelante. Sigue revisando la [entrega](../missions/3-review-and-delivery.md) antes de aceptarla.
