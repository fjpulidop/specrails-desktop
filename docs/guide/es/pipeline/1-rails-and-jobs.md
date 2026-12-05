# Rails y trabajos

Ya tienes specs en el tablero. Aquí es donde se convierten en código. Un **rail** es el carril que lleva una spec a través de todo el pipeline — Architect → Developer → Reviewer → Ship — ejecutando agentes de IA reales para tu proyecto. En esta página verás cómo lanzar un rail, la ejecución en paralelo y cómo seguir el trabajo en vivo.

## Qué es un rail

Imagina la pantalla dividida en dos:

```
SpecsBoard (izquierda)      Rails (derecha)
─────────────────            ─────────────────
#1 Login flow      ─┐
#2 Webhook retry    │  arrastra hacia
#3 Cost limits      │ ────────────►   Rail 1   ▶ Play
#4 Audit log        │
                    └────────────►   Rail 2   ▶ Play
```

Un rail es un **carril de ejecución**. Arrastras una tarjeta de spec desde el SpecsBoard hasta un rail y luego pulsas **▶ Play**. En repositorios git, el rail lanza el pipeline en un git worktree aislado para que la IA pueda editar archivos y ejecutar tests sin tocar tu árbol de trabajo activo. Si el proyecto todavía no es un repo git, Specrails degrada claramente a ejecución en la carpeta compartida y te avisa de que no habrá rama ni tarjeta de PR.

Puedes tener varios rails para organizar el trabajo en carriles con nombre (uno para la funcionalidad en la que estás centrado, otro en cola detrás). Los rails son **dinámicos**: el botón **+ Añadir** de la cabecera de Rails crea un carril nuevo (hasta 12 por proyecto) y los carriles vacíos e inactivos se pueden borrar. Cada rail está respaldado por el servidor, así que tu conjunto de carriles sobrevive a las recargas y es visible para el companion móvil y el agente integrado — el agente incluso puede crear un rail por sí mismo cuando todos los carriles están ocupados.

## Lanzar un rail sobre una spec

1. **Arrastra una tarjeta de spec** desde el SpecsBoard hasta un rail. El ID de la spec aparece en la lista de specs del rail. (¿Prefieres no arrastrar? Usa el popover **Mover a rail** en la tarjeta de la spec — muestra un punto de estado por cada rail para que no dejes trabajo en un carril ocupado.)
2. **Elige un Loop** en la cabecera del rail. Un rail ejecuta un **Loop** — eso es el trabajo que realiza. El predeterminado es el loop `Implement` integrado; también puedes elegir un loop personalizado: uno que hayas construido tú mismo o uno añadido desde la galería de loops (por ejemplo `Freestyle` o `SDD Quick (OpenSpec)`). Mira [El Loop Builder](the-loop-builder).
3. **Pulsa ▶ Play.**

Eso es todo. El rail arranca un proceso de la CLI de IA en el contexto de ejecución correcto y empieza el pipeline.

### Qué hay en la cabecera de un rail

| Control | Qué hace |
|---------|--------------|
| **Pastilla de estado** | `idle`, `running` o `failed`. No hay un estado "completed" aparte — un rail vuelve a `idle` cuando su trabajo termina limpiamente. |
| **Lista de specs** | Los IDs asignados a este rail. Arrastra más para añadirlas, o sácalas para desvincularlas. |
| **Selector de Loop** | El Loop que ejecuta este rail — el `Implement` integrado o un loop personalizado. Mira la tabla de más abajo. Se recuerda por rail. |
| **Selector de perfil** | Qué perfil del proveedor se ejecuta (rails Claude). |
| **Selector de motor** | Qué proveedor ejecuta el rail — Claude o Codex. |
| **▶ Play / ■ Stop** | Iniciar o cancelar. |

### Qué ejecuta un rail: Loops {#rail-loops}

Un rail ejecuta un **Loop** — la receta del trabajo. Un loop está **integrado** y cubre el caso común; cualquier otro es un loop personalizado que añades desde la galería o construyes tú:

| Loop integrado | Comando | Qué hace |
|------|---------|--------------|
| **Implement** | `/specrails:implement` | Un trabajo que cubre todas las specs del rail. Ejecuta el pipeline completo Architect → Developer → Reviewer → Ship. El predeterminado del día a día. |

**Freestyle** y **SDD Quick (OpenSpec)** ya no están integrados. Son plantillas normales de la galería de loops: añade una desde **Loops → Plantillas**, publica tu copia y elígela en un rail como cualquier loop personalizado. La app nunca los ofrece por sí sola, y un rail que estuviera configurado con cualquiera de los dos vuelve a `Implement`. Freestyle necesita un proveedor con soporte de Freestyle (Claude, Codex, Gemini, Kimi o un motor local).

Para ejecutar varias specs, pon las relacionadas (hasta 3) en un mismo rail — `Implement` las ejecuta como un único trabajo conjunto — o reparte las independientes entre varios rails: cada rail con git se ejecuta en paralelo en su propio worktree aislado.

Los integrados también se pueden editar: edita uno en el Loop Builder y publícalo, y todos los rails que lo eligen ejecutan tu versión (usa **Restaurar original** para volver atrás).

Más allá de los integrados, puedes **construir tus propios loops** — repetir un ciclo verify → fix → verify hasta cumplir un objetivo, encadenar comandos de shell entre pasos de IA y más. Esos loops personalizados aparecen en el mismo selector de Loop. Esa es la siguiente gran idea: [El Loop Builder](the-loop-builder).

## La cola de trabajos

Cada vez que pulsas Play, la ejecución del rail se convierte en un **trabajo**. La regla más importante que debes interiorizar:

> **Los rails se ejecutan en paralelo.** Cada lanzamiento respaldado por git aísla su trabajo en un worktree de git por spec, así que varios rails pueden ejecutarse a la vez dentro del mismo proyecto sin pisarse. El trabajo nuevo termina en una tarjeta de decisión **En revisión**, donde puedes crear una draft PR o descartarlo; el trabajo de seguimiento para una spec que ya tiene una PR abierta continúa esa rama de PR en lugar de empezar otra vez desde la rama de integración.

¿Quieres que todo arranque a la vez? El botón **Lanzar todos** de la cabecera de Rails inicia todos los carriles listos de una tacada, tras una única confirmación que enmarca el coste total (N rails × gasto de IA). Los rails vacíos, ya en ejecución o a la espera de una decisión de PR se omiten y se informan en un toast resumen compacto. El agente integrado tiene el mismo poder mediante `specrails_rails(launch_all)` — y creará un rail nuevo cuando no quede ningún carril libre.

Mientras el diálogo **Launch all** está abierto, Specrails ya prepara hasta tres worktrees en segundo plano, así que los rails arrancan antes cuando confirmas; un lanzamiento sin nada preparado rellena su worktree mientras hace el fetch. Tu hook `post-checkout` de Git se sigue ejecutando una vez por cada worktree nuevo. Si cierras el diálogo sin lanzar, lo preparado se descarta.

Los proyectos sin git no tienen aislamiento por worktree ni continuación de PR. Siguen pudiendo ejecutarse, pero el rail escribe directamente en la carpeta compartida del proyecto y el resultado se acepta o se revierte manualmente desde el tablero de specs.

No hay ninguna palanca global de concurrencia que ajustar. El único freno automático se basa en el presupuesto: si has fijado un presupuesto diario (de proyecto o de toda la app), la cola se pausa sola en cuanto el gasto de ese día llega al tope.

## Verlo en marcha

Encuentra todos los trabajos en **Trabajos**, en la barra lateral derecha del proyecto — una lista de tarjetas, la más reciente primero. Cada tarjeta muestra una insignia de estado, la insignia de perfil, una insignia de prioridad, la duración, el coste y el comando lanzado. Encima de la lista:

- **Chips de filtro por estado** — muestra solo los trabajos en un estado concreto.
- **Filtro por rango de fechas** — acota a una ventana temporal.
- **Comparar** — elige dos trabajos y velos lado a lado.

Pulsa cualquier tarjeta para abrir la **vista de detalle del trabajo**, donde están el log en streaming en vivo y las métricas en vivo — y donde, en los trabajos de Claude, un compositor de chat te permite **hacerle preguntas al agente en marcha o dirigirlo a mitad de ejecución** sin detener nada. Eso es la página siguiente: [La vista de detalle del trabajo](the-job-detail-view).

## Cancelar un trabajo

Pulsa **■ Stop** en la cabecera del rail. La app envía `SIGTERM` al subproceso, espera **5 segundos** a que salga limpiamente y luego le aplica `SIGKILL`. No queda nada a medio arrancar.

## Detenerlo todo

Si algo parece ir mal:

- **Un rail** — pulsa **■ Stop** en su cabecera.
- **Pausa automática por presupuesto** — fija un presupuesto diario y la cola se pausará sola cuando el gasto de ese día llegue al tope.
- **Todo** — cierra la app de escritorio o ejecuta `specrails-desktop stop`.

## Integrar en local con cambios sin commit

**Integrar en local** fusiona una entrega aprobada en tu rama de integración (por ejemplo `main`) en este ordenador, sin PR. No necesitas tener el checkout limpio:

- Los cambios sin commit que no tocan los archivos entregados se quedan tal cual.
- Si tus cambios tocan los mismos archivos, Specrails los guarda en un git stash llamado `specrails: before integrating #N (…)`, integra y los vuelve a poner. El aviso dice *Guardé tus cambios locales, integré #N y los restauré.*
- Si al volver a ponerlos hay conflictos con el código integrado, Specrails deja la rama exactamente como se integró y **conserva el stash**: no se pierde nada. La tarjeta muestra *Tus cambios locales están guardados en un stash* con los archivos en conflicto, **Restaurar mis cambios** (reintenta, por ejemplo después de cambiar el código) y el nombre del stash para copiarlo. Después Specrails los restaura por sí mismo en una rama nueva `specrails/restore-local-<id>`, en un worktree aparte: si allí se aplican sin conflictos, hace commit; si no, un resolvedor de conflictos con IA trabaja solo dentro de ese worktree, conservando tu intención y el código integrado, y Specrails hace commit del resultado. La tarjeta lista los archivos restaurados; **Traerlos de vuelta a <rama>** los pasa a tu rama (solo entonces se descarta el stash) y **Descartar la rama restaurada** elimina la rama y conserva el stash. A una misión solo se le informa de lo ocurrido; nunca tiene que ejecutar nada. Las skills y comandos de OpenSpec que genera Specrails (por ejemplo `.claude/skills/openspec-*/SKILL.md`) no cuentan como cambios tuyos: ante un conflicto conservan la versión integrada.
- Los archivos ignorados nunca se guardan en el stash: si alguno choca con la entrega, Specrails te pide que lo muevas antes.
- Si la app se detiene entre guardar y restaurar, restaura tus cambios la próxima vez que se abra el proyecto (solo si sigue en la misma rama).

## Trabajar con una rama de integración {#integration-branch}

Cada repositorio puede tener una rama de integración, por ejemplo `staging` (**Ajustes del proyecto → General → Repositorios y carpetas**). Los nuevos rails y misiones parten de ella, e **Integrar en local** fusiona en ella.

- **El trabajo nuevo parte de la versión más reciente.** Specrails hace primero `fetch` de `origin`. Si tu rama local tiene commits integrados que `origin` aún no tiene, el trabajo nuevo parte de tu rama local, así que incluye lo que integraste y todavía no subiste. Si cada lado tiene commits que el otro no tiene, parte de tu rama local y lo registra como aviso: haz `pull` para incluir los demás.
- **Hacer push tras integrar en local** (en los ajustes del repositorio) hace que **Integrar en local** suba también la rama de integración a `origin`, para que otras personas y otros ordenadores partan de ella. El push nunca se fuerza: si `origin` ha avanzado, la integración se queda en este ordenador, y el aviso y la tarjeta dicen que el push falló, con el comando para terminarlo. Está desactivado por defecto. Desde un agente: `specrails_projects` `repository_update` con `options.pushAfterLocalMerge`.
- **Ponerse al día tras una release.** Con esa opción activada, **Integrar en local** primero avanza tu rama de integración local cuando `origin` ha avanzado y tu rama solo va por detrás (por ejemplo, después de que una release devuelva `main` a `staging`), así la integración parte de ahí y el push entra. Nunca fusiona ni fuerza: una rama con commits propios sin subir, o cambios sin commit que el avance pisaría, se quedan como están y el push lo avisa.

## Previsión de tiempo y coste {#launch-forecast}

Antes de pulsar Lanzar, un rail puede mostrar cuánto suelen tardar las ejecuciones como esta y, cuando tiene sentido, cuánto suelen costar, por ejemplo *Normalmente 6–9 min · $2–4 en ejecuciones como esta*.

El rango es la mitad central de tu propio historial: del percentil 25 al 75 de las ejecuciones completadas en este proyecto con el mismo loop o comando y el mismo motor. Necesita al menos 5 ejecuciones comparables. Hasta entonces la línea dice *Aún no hay suficiente historial* en lugar de adivinar. Solo se usan costes que informó el proveedor; los costes estimados se dejan fuera. Es una estimación, nunca una factura.

La cifra en dólares solo aparece cuando se sabe que el motor factura por uso (por ejemplo, una clave de API). Con un plan de suscripción, o mientras aún no se conoce el modo de facturación, solo se muestra el tiempo. Si el rail tiene varias specs, el rango es para una spec y lo dice con *(por spec)*. Si el gasto de hoy más el extremo alto del rango pudiera alcanzar tu presupuesto diario, la línea añade *Puede pausarse por presupuesto* con un enlace a los ajustes de presupuesto. Si el presupuesto de hoy ya está agotado, Lanzar te pide confirmar antes, porque la ejecución se pausaría hasta que se restablezca.


## Límites de uso {#usage-limits}

Los planes de suscripción limitan cuánto puedes usar en una ventana de 5 horas y en una semanal. La app lee ese límite del proveedor mientras tus ejecuciones trabajan, así que conoce la hora exacta en que se restablece cada ventana en vez de adivinarla a partir del texto del proveedor.

- **Barra de estado.** El medidor de uso muestra el proveedor más cerca de su límite; se vuelve ámbar al 80 % y rojo al 90 % de una ventana, con el nombre del proveedor. Ajustes ▸ Uso de suscripciones muestra las mismas cifras. Cuando el proveedor rechaza peticiones muestra *límite · se restablece 15:00*, y una notificación lo avisa una vez (categoría **Límites de gasto** en Ajustes ▸ Notificaciones).
- **Comprobaciones de lanzamiento.** **Lanzar todos** comprueba, en uno o dos segundos: el disco libre donde viven los worktrees (no lanza con menos de 1 GB y avisa por debajo de 5 GB), si cada motor y GitHub tienen la sesión iniciada y cuánta cuota queda. Lanzar N rails en una ventana al 80 % o más, o en una rechazada, muestra un aviso con la hora de restablecimiento. Una comprobación fallida bloquea el lanzamiento hasta que la corrijas.
- **En pausa en el límite.** Cuando una ejecución llega al límite se pausa en vez de fallar. Se reanuda sola al restablecerse y reintenta el paso que el proveedor rechazó. Desactívalo para una ejecución con **No reanudar sola**, reanúdala ya con **Reanudar ahora** o, en un loop cuyos pasos ejecuta la app, **Continuar ahora con** otro proveedor; el nuevo proveedor recibe lo hecho hasta entonces como contexto, nunca como instrucciones. La pausa sobrevive a un reinicio. Una ejecución nunca arranca mientras el ordenador duerme: espera a que lleve dos minutos despierto.
- **Misiones.** Un turno de misión que llega al límite deja una tarjeta con la hora de restablecimiento. Nunca continúa sola: elige **Continuar a las 15:00** o **Continuar ahora con** otro proveedor.

Tras tres rechazos seguidos, la ejecución se detiene con el mensaje del propio proveedor, como antes.

## A dónde ir después

- [El Loop Builder](the-loop-builder) — qué ejecuta un rail y cómo construir tus propios loops.
- [La vista de detalle del trabajo](the-job-detail-view) — fases, métricas en vivo, tarjetas de spec.
- [Elegir un motor por rail](picking-an-engine-per-rail) — Claude o Codex.
