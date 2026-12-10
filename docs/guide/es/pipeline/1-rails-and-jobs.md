# Elige un loop y sigue su rail

Un rail es el carril donde se construyen las specs. Su loop es el proceso que sigue, y cada lanzamiento es una ejecución. Una misión puede lanzar rails por ti; en el Tablero los lanzas tú.

## Lanza un rail

1. Arrastra una spec a un rail, o pulsa `M` en una tarjeta enfocada y elige el rail.
2. Comprueba el motor, el modelo y el loop. Si el proyecto tiene varios repositorios, comprueba también cuáles.
3. Pulsa **Lanzar**.

En un repositorio Git, cada ejecución trabaja en su propia copia aislada, así que varios rails pueden ejecutarse a la vez sin tocar tu carpeta. En una carpeta sin Git, la ejecución trabaja directamente sobre tus archivos y no hay pull request.

Las specs del mismo rail se construyen juntas en una sola ejecución. Pon las specs independientes en rails distintos. **Añadir rail** crea otro, y **Lanzar todos** arranca todos los rails listos tras tu confirmación.

## Qué ejecuta un rail {#rail-loops}

El loop que debes elegir para una spec es **Implement**:

1. Un arquitecto planifica el cambio.
2. Un desarrollador lo construye.
3. Specrails ejecuta las comprobaciones de tu proyecto.
4. Un revisor compara el resultado con la spec.

Si las comprobaciones o el revisor encuentran un problema, un corrector lo arregla y vuelven a mirar. Cuando todo pasa, el trabajo se convierte en una [entrega](../missions/3-review-and-delivery.md) sobre la que decides.

El selector también lista tus propios loops, incluidos los que añades desde la [galería de plantillas](5-the-loop-builder.md). Si la spec tiene un [triaje](../specs/1-specs-and-the-backlog.md#triage) y no has elegido loop, el rail empieza con el recomendado.

Otros tres loops vienen con la app pero no se eligen en un rail:

- **Arreglar CI del PR** repara una pull request. Empieza desde **Arreglar CI / conflictos** en una entrega, desde la oferta de una misión, o desde **Ejecutar sobre una PR…** en **Loops**.
- **Probar en dispositivo móvil** abre tu app en un dispositivo. Necesita el plugin Tapflow, y empieza tras una entrega o desde **Loops**.
- La [entrega de un Intent](../missions/6-intent-mode.md#intent-hand-off) empieza cuando pulsas **Entregar**.

## Previsión de tiempo y coste {#launch-forecast}

Antes de lanzar, el rail muestra cuánto suelen tardar ejecuciones como esta y cuánto suelen costar, por ejemplo *Normalmente 6–9 min · 2–4 $ para ejecuciones como esta*. Sale de tus propias ejecuciones terminadas en este proyecto con el mismo motor. Hasta que hay al menos cinco, dice **Aún no hay suficiente historial**. El coste aparece solo cuando el motor cobra por uso. Es una estimación, no una factura.

**Puede pausarse por el límite** significa que esta ejecución podría alcanzar uno de tus [límites de gasto](../insights/1-analytics-and-cost-tracking.md#daily-budget). Cuando se agota un límite, se rechazan los lanzamientos hasta que lo subas o se reinicie.

## Por qué una ejecución espera antes de empezar

- **No hay hueco libre.** La app ejecuta a la vez solo tantos rails como permitan tu ordenador, el proyecto y el proveedor de IA. La ejecución dice qué espera (un hueco libre, la CPU, la memoria o la cuota del proveedor) y empieza sola.
- **Límite de revisión.** En **Ajustes del proyecto ▸ Presupuesto** puedes fijar un **Límite de revisión**: cuántas entregas pueden esperarte a la vez. Cuando se alcanza, decide sobre una antes de lanzar algo nuevo.
- **Una comprobación fallida.** **Lanzar todos** comprueba el espacio libre en disco y si tus motores y GitHub tienen la sesión iniciada. Arregla la comprobación fallida y pulsa **Comprobar de nuevo**.

## Límites de uso {#usage-limits}

Los planes de suscripción limitan cuánto puedes usar en un periodo. Cuando una ejecución alcanza ese límite, se pausa en lugar de fallar, y se reanuda sola cuando el límite se reinicia. También puedes elegir:

- **Reanudar ahora**.
- **No reanudar sola**, para dejarla en pausa.
- **Continuar ahora con** otro proveedor, cuando la ejecución lo permite. El trabajo hecho hasta ahora se conserva.

En una misión, elige si continuar cuando el límite se reinicie o ahora con otro proveedor.

## Pausar o detener

En un rail en marcha, **Pausar** espera a que termine el paso actual, y **Reanudar** continúa la misma ejecución. **Detener** la termina; todavía puedes [continuarla](2-the-job-detail-view.md) más tarde. Las ejecuciones que no se pueden pausar muestran solo **Detener**.

## Trabaja en una rama de integración {#integration-branch}

La rama de integración es donde se junta tu trabajo, por ejemplo `staging`. El trabajo nuevo parte de ella e **Integrar en local** fusiona en ella. Se fija en **Ajustes del proyecto ▸ Rama base**. Si la dejas vacía, es la rama por defecto del repositorio.

Cada repositorio puede tener la suya: **Ajustes del proyecto ▸ General** y luego **Editar** en el repositorio. Ahí también puedes activar **Hacer push tras integrar en local**, que además hace push de la rama a `origin` después de cada integración local. Nunca fuerza: si se rechaza el push, la entrega lo dice y tu trabajo se queda en este ordenador.
