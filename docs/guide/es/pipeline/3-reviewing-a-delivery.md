<!-- guide-revision: mission-first-v1 -->

# Revisa una entrega en la app {#review-a-delivery}

Una entrega lista para revisar tiene dos vistas: **Resumen** (el veredicto, la evidencia y los botones de decisión) y **Cambios** (lo que la entrega cambió de verdad). Abre la revisión desde el botón **Revisar** de la entrega y elige **Cambios**.

## Lee los cambios

La lista de archivos de la izquierda muestra cada archivo cambiado con su estado (añadido, modificado, eliminado, renombrado), sus recuentos de líneas `+` y `−` y una marca cuando lo das por visto. El diff de la derecha carga un archivo cada vez, así que un cambio grande sigue siendo ágil. Alterna entre las disposiciones **Unificado** y **Dividido**; Specrails recuerda tu elección. Un archivo muy grande muestra sus primeras líneas con **Cargar el diff completo del archivo**; un archivo binario se indica como binario.

Los cambios se miden desde el punto en que la entrega se separó de su rama base, así que lo que llegó a la base después no aparece. Si la entrega aún no tiene una rama combinada, puedes elegir la rama de qué spec leer. Una entrega de un Intent que trabajó en varios repositorios muestra los cambios de todos ellos, medidos desde el commit en el que empezó el Intent.

## Notas del revisor sobre el código

Los hallazgos del revisor, los riesgos que señaló y los comentarios de revisión que la ejecución debía resolver aparecen bajo la línea a la que se refieren. Las notas que no nombran archivo ni línea se listan encima de la lista de archivos, así que nada se oculta. Las entregas antiguas, y los revisores que no indicaron un lugar, muestran sus hallazgos en esa lista.

## Pide al agente que cambie algo

Selecciona líneas pulsando sus números (Mayús-clic amplía el rango), elige **Pedir un cambio al agente** y describe el cambio. Specrails lo guarda como feedback de revisión en la spec, con el archivo, el rango de líneas y el código seleccionado, y muestra un mensaje con un enlace a la spec. La próxima ejecución sobre esa spec lo recibirá. Para lanzarla ya, usa **Pedir cambios** en el Resumen. Aquí no hay hilos de comentarios entre personas; habla con tu equipo en GitHub.

## Ábrelo en tu editor

**Abrir en el editor** abre el archivo, en la línea seleccionada, en VS Code, Cursor o un IDE de JetBrains. Elige el editor en **Ajustes → Código → Editor**. El archivo se abre desde tu propia copia del proyecto, donde puede que la rama de la revisión no esté activa.

## Ve los conflictos antes de fusionar {#merge-preview}

Cada entrega que te espera se compara con su rama base **tal como está ahora** (el último `origin/<base>` traído), sin tocar tu checkout: Git fusiona las dos en memoria y no se escribe nada en tu repositorio. La tarjeta del rail, el paquete de revisión y el live board indican entonces:

- **Choca con main en …**: el cambio ya no entra limpio; se listan los archivos. Se muestra con el aspecto de aviso.
- **Choca con el Rail N en …**: otra entrega que espera sobre la misma base cambia las mismas líneas, así que la que se fusione en segundo lugar tendrá conflictos.
- **main avanzó N commits desde que se creó esta rama**: la base avanzó; plantéate actualizar la rama antes de decidir.
- **Ya está en main**: el cambio ya entró (por ejemplo tras un squash merge).

En el tablero en vivo el resultado es un chip corto (**2 conflictos**, **Choca con 1 ejecución**, **Base avanzada**) cuya frase completa aparece al pasar el puntero por encima o al darle el foco. La vista previa se actualiza cuando una entrega cambia de estado o termina una ejecución. Cuando Specrails fusiona varios resultados por su cuenta, fusiona primero los que entran limpios. Hace falta Git 2.38 o posterior; con un Git más antiguo la vista previa indica que no está disponible.

## Merece un vistazo antes de aceptar {#watch-outs}

El bloque **Merece un vistazo antes de aceptar** del paquete de revisión lista lo que pide tu atención. Las dependencias que no se pudieron instalar (por ejemplo, un registro privado que respondió 401) van primero, porque las comprobaciones que las necesitan no se ejecutaron. Cuando la verificación se dejó a la CI, el paquete avisa *Sin verificar en local: una comprobación no pudo ejecutarse aquí y la verificación se dejó a la CI. Revisa la CI del pull request antes de mergear.* En una entrega que abarca varios repositorios, los recuentos de archivos de prueba cubren todos los repositorios.

## Elige qué pasa con una entrega {#pr-decision}

Una ejecución terminada te pide una sola cosa: qué hacer con su resultado. La tarjeta muestra un botón principal para el siguiente paso (crear el PR, publicarlo o verificarlo) y, a su lado, **Revisar**, que abre el paquete de revisión en lenguaje claro. Todo lo demás está en **Más acciones**:

- **Cambiar a la rama** pone la rama en la carpeta de tu proyecto para que la pruebes.
- **Integrar en local** fusiona el resultado en tu rama base en este equipo. No necesita GitHub y confirmas antes.
- **Descartar** elimina el resultado y su rama. Confirmas antes.

Si una acción falla, el aviso dice qué no se pudo hacer y ofrece **Reintentar**.

Cuando una entrega tiene un pull request por repositorio y unos dependen de otros, mergear o publicar un repositorio antes que aquellos de los que depende se rechaza con **Primero mergea los PRs de los que depende**. Aun así puedes forzarlo tras confirmarlo, con **Forzar de todos modos**.

## Deja que Specrails mantenga la PR en verde {#pr-ci}

Cuando creas una PR desde una misión, la conversación ofrece **Vigilar y arreglar el CI de la PR #N**. Es opcional y nunca arranca sola. Elige **Iniciar** y Specrails espera a los checks de la PR, arregla los que fallan, resuelve los conflictos con la rama base haciendo merge de ella, comprueba el resultado en tu equipo y sube el arreglo a la misma PR hasta que los checks queden en verde. Puedes seguirlo en la barra de ejecuciones ("Esperando al CI", "Arreglando los checks que fallan", "Subiendo cambios a la PR").

Nunca hace push forzado, nunca reescribe la rama, nunca debilita un check y nunca publica, hace merge ni cierra la PR: esas decisiones son tuyas. Si no puede terminar (los checks siguen fallando, un check obligatorio nunca informa, necesita un secreto que solo tú puedes dar), se detiene y explica por qué. **Ahora no** oculta la oferta para esta entrega. Puedes iniciarlo más tarde con **Arreglar CI** en **Más acciones** de la card de la PR o del carril.

## Teclado

| Tecla | Acción |
| --- | --- |
| `j` / `k` | Archivo cambiado siguiente / anterior |
| `n` / `p` | Nota del revisor siguiente / anterior |
| `v` | Marcar el archivo como visto |

Las teclas se ignoran mientras escribes en un campo. Marcar un archivo como visto es privado: si el archivo cambia en una revisión posterior, muestra **Cambió desde que lo viste** y vuelve a contar como no visto.
