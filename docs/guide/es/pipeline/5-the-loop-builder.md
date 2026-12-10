# Crea un loop personalizado reutilizable {#loop-builder}

Un loop es el proceso que sigue un rail: un conjunto de pasos conectados que se repite hasta terminar el trabajo. **Loops** contiene los que vienen con la app, los que creas tú y una galería de plantillas. Los comparten todos tus proyectos.

## Parte de uno que ya existe

- **Integrados.** **Implement** y **Arreglar CI del PR** vienen con la app, además de **Probar en dispositivo móvil** con el plugin de pruebas móviles. Puedes editarlos: cuando publicas, tu versión se usa en todas partes. **Restaurar original** vuelve al que vino con la app, y **Duplicar** hace una copia aparte. No se pueden borrar.
- **Plantillas.** Pulsa **Usar plantilla** para obtener una copia, ajústala y publícala. Por ejemplo, **Freestyle** entrega la spec al modelo con total libertad, **SDD Quick (OpenSpec)** sigue un proceso corto que parte de la spec, y **Barrido de drift** compara tus specs con el código sin cambiar nada. Las plantillas marcadas **Requiere spec** se ejecutan en un rail; las **Autónoma** se ejecutan desde **Loops**.
- **Desde cero.** Pulsa **Nuevo loop**.

## Constrúyelo

Arrastra pasos desde la lista de la izquierda y conéctalos. Selecciona un paso para configurarlo. Los tipos principales son:

- **IA**: un prompt o un rol de agente que hace el trabajo.
- **Verificar** y **Shell**: ejecutan tus comprobaciones o un comando.
- **Decisión** y **Condición**: eligen a dónde ir después. Así es como un loop se repite.
- **Aprobación** y **Pregunta**: esperan por ti.
- **Fin**: termina con éxito o con fallo.

El camino que dibujan las flechas es el orden de los pasos. **Ordenar** pone en orden el lienzo. Un panel lista los problemas por corregir, y **Vista previa** muestra qué enviará cada paso sin ejecutar nada.

Un buen loop comprueba su propio trabajo: tras cada cambio, ejecuta una comprobación y, si falla, devuelve el fallo para que se arregle. Da a cada rol solo el acceso que necesita.

## Agentes, modelos y esfuerzo

Selecciona un paso de agente para elegir su proveedor, modelo y esfuerzo de razonamiento, o déjalos vacíos para usar los de la misión o el rail. Los pasos con el mismo rol en un loop comparten estos ajustes.

## Fija límites

Abre **Ajustes avanzados ▸ Límites de ejecución**, para que un loop nunca se ejecute para siempre:

| Límite | Qué hace |
| --- | --- |
| **Iteraciones máximas** | Cuántas veces puede dar la vuelta |
| **Tiempo límite (min)** | Cuánto puede tardar toda la ejecución. 0 significa sin límite de tiempo |
| **Coste máx ($)** | Se detiene antes del siguiente paso cuando la ejecución ha costado esto. Puede pasarse por un paso |

## Publica y ejecuta

Un loop es un **Borrador** hasta que pulsas **Publicar**. Mientras editas un loop publicado, los rails siguen usando la última versión publicada. No puedes cambiar ni borrar un loop mientras se ejecuta.

Los loops publicados que necesitan una spec aparecen en el selector de loops del rail. Los demás empiezan con **Ejecutar**, donde eliges el proyecto, el proveedor y el modelo, y opcionalmente **Pausar y preguntar en (USD)**, una cantidad a la que la ejecución te pregunta si seguir.

En un proyecto con varios repositorios, elige el repositorio de cada comando.

Usa **Exportar** e **Importar** para mover loops entre ordenadores.

## Convierte loops antiguos

Los loops hechos con el motor anterior puede que ya no arranquen. Si un rail lo dice, abre el loop en **Loops** y pulsa **Convertir a Core**. Guarda un borrador; revísalo y publícalo. El original todavía se puede exportar.

**Comprobación de migración a Core** aparece mientras tengas loops antiguos. Pulsa **Comprobar** para ver cuáles necesitan atención. No cambia nada.
