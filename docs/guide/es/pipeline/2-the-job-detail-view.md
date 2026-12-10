# Inspecciona una ejecución antes de reintentar

Abre una ejecución desde **Trabajos**, un rail o una misión para ver qué está haciendo, qué necesita de ti y por qué se detuvo.

## Qué muestra la página

La línea superior muestra el estado, el tiempo y el paso actual. Debajo están las pestañas:

- **Motivos del fallo**, si la ejecución falló. Dice **Continuar** si la detuviste tú.
- **Grafo de ejecución**: el camino que siguió la ejecución. Elige un paso para ver sus intentos; **Solo el camino recorrido** oculta el resto.
- **Detalle del registro**: cada paso con su salida. Las vistas **Pasos**, **Historia** y **Log** muestran más o menos. Desplázate hacia arriba para leer y usa **Reanudar seguimiento** para volver al paso en vivo.

Un trabajo sencillo tiene una sola pestaña **Log** en lugar del grafo. Junto a las pestañas, **Detalles** muestra el coste, los turnos y los tokens. El coste es la cifra real del proveedor, así que puede aparecer solo al final.

La página de una ejecución terminada separa **Implementación**, **Validación**, **Archivo** y **Entrega**. Una ejecución puede terminar sin que se cumpla su spec, así que mira **Validación** y no solo si la ejecución tuvo éxito.

## Guía una ejecución

- **Pausar** se detiene tras el paso actual; **Reanudar** continúa la misma ejecución. Algunas ejecuciones no se pueden pausar.
- **Detener ejecución** la termina. El trabajo se conserva y puedes continuarla más tarde.
- Si la ejecución admite instrucciones, escribe una bajo el log. El agente la lee en su siguiente turno.

Si la ejecución te pregunta algo, la pregunta aparece sobre ese cuadro, y también en Pendientes y en la misión. Elige una opción o escribe tu respuesta. Puede tratarse de una [comprobación que falla o un cambio que nadie pidió](../missions/3-review-and-delivery.md#run-questions).

Eliges el esfuerzo de razonamiento antes de lanzar, en la tarjeta de lanzamiento de la misión o en el rail, cuando el loop y el motor lo permiten.

## Cuando una ejecución falla

**Motivos del fallo** dice qué pasó y dónde, por ejemplo tests fallidos, un límite de uso, una herramienta que falta, un puerto en uso, tareas sin terminar o un tiempo agotado. Si los registros no lo dicen, muestra **Causa desconocida**. Debajo están las vías para seguir que pueden funcionar, cada una con lo que hace:

| Acción | Qué hace |
| --- | --- |
| **Continuar** | Conserva todo el trabajo y sigue desde el paso que falló |
| **Continuar a revisión** | La manda a revisión, con lo que queda como comprobaciones para que hagas tú |
| **Editar la spec y relanzar** | Abre la spec; lánzala de nuevo tras cambiarla |
| **Arreglar el entorno** | Muestra lo que necesita tu ordenador y el comando que ejecutar |
| **Empezar de nuevo** | Ejecuta otra vez desde el principio, sin el trabajo de este intento. Está en el menú **⋯** |

Un **puerto en uso** no es un fallo del cambio: detén el otro proceso y ejecútala de nuevo.

Bajo la tarjeta, **Análisis de IA** lee el log y explica la causa, citando las líneas que usó. Puede sugerir opciones en **Elige cómo seguir**; haz clic en una, o escribe la tuya con **Otra instrucción…**. Es la opinión de una IA, así que comprueba las líneas que cita.

Si una ejecución se detiene de la misma manera varias veces, la página lo dice. Elige otra vía en lugar de repetirla.

## Intentos

Cada vez que continúas, la ejecución se convierte en un nuevo intento del mismo trabajo. La página muestra cuál estás mirando y te deja abrir los demás; solo el último cuenta como pendiente.

Cuando Specrails sabe cómo arreglar un fallo, continúa una vez por sí solo y lo dice. Nunca lo hace con credenciales, gasto o límites de uso, ni con una ejecución que detuviste. Desactívalo en **Ajustes ▸ Proveedores de IA ▸ Continuar ejecuciones fallidas**.

Para repetir parte de un loop, elige un intento terminado en el grafo y **Repetir desde aquí**.

## Ejecuciones guardadas

Abre **Ejecuciones guardadas** en la página **Trabajos** para continuar una ejecución después de que la app se cerrara o fallara. Si un paso se interrumpió mientras cambiaba archivos, mira primero sus cambios y elige qué pasos continuar. Los pasos completados no se repiten.

Las ejecuciones se conservan indefinidamente. Para borrar las antiguas, abre **Conservación del historial**, fija los días, guarda y usa **Previsualizar limpieza** antes de **Eliminar historial caducado**. Las ejecuciones activas y las entregas pendientes nunca se borran. El log del trabajo y los costes siempre se conservan.

## Compara e informa

En **Trabajos**, **Comparar 2 trabajos** muestra dos ejecuciones lado a lado. Para informar de un problema, consulta [diagnósticos](../settings/3-pipeline-telemetry-and-diagnostics.md).
