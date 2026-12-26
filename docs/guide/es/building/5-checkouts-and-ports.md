# Copias de trabajo y puertos

Una Spec se construye en su propia copia de trabajo: un worktree de Git por cada repositorio que cambia, todos en la misma rama, guardados fuera de la carpeta de tu proyecto. Tu propia carpeta y tu rama quedan intactas, así que se pueden construir varias Specs a la vez.

## Ramas

Cada copia parte de la rama de integración del repositorio (**Ajustes del proyecto ▸ Rama**, o la de cada repositorio en **General**). Volver a construir la Spec, o relanzarla, sigue en las mismas copias. Una [cadena](4-chains.md) usa una sola copia y una sola rama para todas sus Specs.

En un repositorio donde nadie ha hecho todavía ningún commit no hay de dónde partir. La tarjeta lo dice antes de que pulses, con un botón que hace el primero. Si en su carpeta ya hay archivos, ese commit los deja fuera: si el agente los necesita, haz tú el commit con ellos.

Specrails no deja ninguno de sus propios archivos en la copia, y solo Specrails hace commit y push desde ella.

## Puertos {#ports}

Dos Specs construidas a la vez intentarían usar el mismo puerto al arrancar un servidor o pasar tests de extremo a extremo. Por eso la copia de cada Spec recibe su propio pequeño bloque de puertos: cada proceso arrancado ahí recibe `PORT` (salvo que ponga el suyo) y `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` y `SPECRAILS_RUN_PORT_RANGE_END`. Haz que tu servidor de desarrollo y la configuración de tus tests lean `PORT` y no chocarán. La vista de [procesos en segundo plano](../insights/4-background-processes.md) muestra qué sirve cada uno.

## Cuando una Spec termina

Cuando una Spec se cierra o se descarta, se detienen los procesos que su construcción dejó en marcha. Un día después, sus copias se quitan del disco. No se pierde nada:

- Lo que nadie confirmó se aparta antes en una rama propia.
- La rama de la Spec se queda.
- Restaurar la Spec y volver a construirla monta de nuevo las copias donde estaba su trabajo.

Una copia que todavía necesita otra Spec, como la de una cadena que no ha terminado, se conserva.
