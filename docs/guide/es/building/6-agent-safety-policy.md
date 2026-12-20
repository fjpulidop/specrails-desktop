# La política de seguridad de los agentes

Los agentes que construyen una Spec, y los agentes de las misiones, trabajan sin preguntarte antes de cada comando. Algunas acciones son demasiado arriesgadas para dejarlas en sus manos, así que Specrails comprueba cada llamada a herramienta de un agente de Claude contra una breve lista de denegación antes de que se haga.

## Qué se bloquea

| Bloqueado | Por qué |
| --- | --- |
| Push forzado (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Reescribe el historial compartido |
| Push a la rama de integración | El trabajo solo llega a ella mediante una pull request que fusiona una persona |
| Borrar una rama remota, o ramas protegidas y ramas ajenas a la de la Spec | Las ramas pertenecen a su Spec |
| `git reset --hard` fuera de la rama propia de la Spec | Puede destruir el trabajo de otra persona |
| Fusionar una pull request | Tú decides qué se fusiona |
| Borrados recursivos fuera del checkout de la Spec y las carpetas temporales, o con un destino que no se puede conocer | Solo se pueden borrar los archivos propios de la Spec |
| Leer o escribir credenciales como `~/.ssh`, `~/.aws`, llaveros y el almacén de secretos de Specrails | Los agentes nunca necesitan tus claves |
| Modificar los archivos de la propia política | Para que un agente no pueda desactivarla |

Todo lo demás funciona como siempre.

## Procesos que se quedan en marcha

Mientras construye una Spec, si un agente arranca desde su propio shell algo que sigue en marcha (el servidor de tu app, un vigilante de archivos), separado con `nohup`, `setsid`, `disown` o un `&` al final, se le frena y se le pide que lo arranque a través de Specrails. Así aparece en **Procesos** de la misión, con sus logs y un botón para detenerlo: consulta [procesos en segundo plano](../insights/4-background-processes.md). El trabajo en paralelo al que espera el mismo comando, y un servidor que el propio agente arranca y detiene, siguen adelante.

## Qué ves

El agente recibe el motivo y continúa sin esa acción, o explica lo que necesita. La conversación muestra una fila **Bloqueado por la política de Specrails** con la regla y el motivo, y la auditoría de acciones de los agentes registra cada denegación (consulta [diagnostica un problema con evidencias](../settings/3-telemetry-and-diagnostics.md)).

## Dónde se aplica

- Agentes que construyen una Spec, cada uno en su propio checkout, y misiones.
- Solo agentes de Claude. Con otros proveedores, Specrails ve el comando mientras se hace y detiene el trabajo; la rama y la entrega siempre las hace Specrails, no el agente.
- macOS y Linux; la política aún no se instala en Windows.

Es una barandilla, no un sandbox: detiene los comandos destructivos habituales, pero no hace seguro a un agente hostil. Si la propia comprobación falla, una llamada que se parezca a algo de la lista se sigue bloqueando; las demás siguen adelante. Sigue leyendo la [entrega](3-verification-review-and-delivery.md) antes de fusionarla. Las [reglas de un rail](2-rules-and-limits.md) añaden sus propios límites por encima.
