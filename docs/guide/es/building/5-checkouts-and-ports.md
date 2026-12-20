# Checkouts y puertos

Una Spec se construye en un checkout propio: un worktree de Git por cada repositorio que cambia, todos en la misma rama, guardados fuera de la carpeta de tu proyecto. Tu propia carpeta y tu rama quedan intactas, así que se pueden construir varias Specs a la vez.

## Ramas

Cada checkout parte de la rama de integración del repositorio (**Ajustes del proyecto ▸ Rama base**, o la de cada repositorio en **General**). Volver a construir la Spec, o relanzarla, sigue en los mismos checkouts. Una [cadena](4-chains.md) usa un solo checkout y una sola rama para todas sus Specs.

Specrails no deja ninguno de sus propios archivos en el checkout, y solo Specrails hace commit y push desde él.

## Puertos {#ports}

Dos Specs construidas a la vez intentarían usar el mismo puerto al arrancar un servidor o pasar tests de extremo a extremo. Por eso el checkout de cada Spec recibe su propio pequeño bloque de puertos: cada proceso arrancado ahí recibe `PORT` (salvo que ponga el suyo) y `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` y `SPECRAILS_RUN_PORT_RANGE_END`. Haz que tu servidor de desarrollo y la configuración de tus tests lean `PORT` y no chocarán. La vista de [procesos en segundo plano](../insights/4-background-processes.md) muestra qué sirve cada uno.

## Cuando una Spec termina

Cuando una Spec se cierra o se descarta, se detienen los procesos que su construcción dejó en marcha. Un día después, sus checkouts se quitan del disco. No se pierde nada:

- Lo que nadie confirmó se aparta antes en una rama propia.
- La rama de la Spec se queda.
- Restaurar la Spec y volver a construirla monta de nuevo los checkouts donde estaba su trabajo.

Un checkout que todavía necesita otra Spec, como el de una cadena que no ha terminado, se conserva.
