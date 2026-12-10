# Revisa y entrega el cambio

Cuando una ejecución termina, su trabajo te espera en una entrega. Mira qué cambió y cómo se comprobó, y decide qué pasa con ello. Nada llega a tu proyecto ni a GitHub hasta que tú lo digas.

## Elige qué pasa con una entrega {#pr-decision}

La tarjeta de entrega muestra un botón principal para el siguiente paso y **Revisar**, que abre el paquete de revisión. El resto está en **Más acciones**.

| Acción | Qué hace |
| --- | --- |
| **Crear PR** | Hace push de la rama y abre una pull request en borrador |
| **Publicar** | Abre la pull request en borrador para la revisión de tu equipo |
| **Integrar en local** | Fusiona el resultado en tu rama de integración en este ordenador. No hace falta GitHub; confirmas antes |
| **Cambiar a la rama** | Pone la rama en la carpeta de tu proyecto para que la pruebes |
| **Descartar** | Cierra la entrega y devuelve sus specs al backlog. Confirmas antes |

Specrails nunca fusiona una pull request: lo haces tú o tus revisores en GitHub.

Una ejecución normalmente abre una pull request nueva. Para añadir su trabajo a una que ya está abierta, elige **PR nueva** en el rail antes de lanzar y elige la pull request, o escribe su número. La ejecución trabaja en esa rama y hace push a ella. No se pueden usar pull requests de forks.

## Lee el paquete de revisión

**Resumen** contiene el veredicto, los botones de decisión y estas secciones, cuando corresponden:

- **Qué mirar**: la lista corta del revisor de IA con riesgos, código que ningún test cubre y comprobaciones que solo puede hacer una persona. Empieza por aquí.
- **Vista previa de la fusión**: si el cambio todavía se fusiona sin conflictos.
- **Requiere ojo humano**: reglas del proyecto que ninguna comprobación automática puede verificar.
- **Requisitos demostrados**: cuántos requisitos de la spec demuestra un test que pasa.
- **Derivación**: para un cambio construido en [Intent](6-intent-mode.md), cuánto de él explica la spec.
- **Merece un vistazo antes de aceptar**: avisos, como dependencias que no se instalaron, una puntuación baja del revisor, código sin tests o **Sin verificar en local**.
- **Lo que pediste**, **Lo que se hizo**, **Qué hizo el agente** y **Cómo se comprobó**. La última separa lo que midió Specrails, lo que informó la IA y lo que puntuó el revisor.

Lee con cuidado **No es una entrega limpia**: el cambio pasó, pero con evidencias más débiles. Puede que una comprobación fallara y luego pasara al repetirla, que una comprobación se omitiera por decisión tuya, o que el cambio se integrara sin volver a verificarlo.

**Cambios** muestra cada archivo cambiado, en disposición **Unificado** o **División**, con las notas del revisor bajo las líneas a las que se refieren. Selecciona líneas y pulsa **Pedir un cambio al agente** para guardar la nota en la spec para su próxima ejecución. El botón **Abrir en** abre el archivo en el editor elegido en **Ajustes ▸ Código**. Usa `j` / `k` para moverte entre archivos, `n` / `p` entre notas y `v` para marcar un archivo como visto.

Para que se cambie algo ahora, pulsa **Pedir cambios** en el Resumen y descríbelo. El agente continúa en la misma rama y actualiza esta entrega. **Tirar esto** la descarta.

## Cuando la rama base se ha movido

Specrails comprueba cada entrega con su rama base tal como está ahora, sin tocar tu carpeta. Te avisa cuando el cambio entra en conflicto con la base, cuando choca con la entrega de otro rail y cuántos commits se ha movido la base. Esto necesita Git 2.38 o posterior.

- **Conflictos.** Si el paquete ofrece **Resolver y verificar**, un agente resuelve el conflicto en la copia propia de la entrega y vuelve a ejecutar las comprobaciones. La entrega original sigue disponible, y tú decides si integrar.
- **La base cambió los mismos archivos.** **Integrar en local** se detiene y dice que el resultado combinado nunca se verificó. Pulsa **Actualizar y verificar** para poner la entrega al día y comprobarla de nuevo, o **Integrar igualmente**.

## Integra en local con cambios sin confirmar

No necesitas una carpeta limpia. Los cambios que no tocan los archivos entregados se quedan donde están. Los cambios que se solapan se guardan en un stash de Git y se vuelven a poner después. Si al volver a ponerlos hay conflicto, la integración se mantiene, el stash se conserva y la tarjeta ofrece **Restaurar mis cambios**.

## Mantén la pull request en verde {#pr-ci}

Después de crear una pull request desde una misión, la conversación se ofrece a vigilar y arreglar su CI. Pulsa **Iniciar**, o usa **Arreglar CI / conflictos** en la entrega más tarde. El loop **Arreglar CI del PR** espera a las comprobaciones, arregla las que fallan, resuelve conflictos con la rama base, verifica en tu ordenador y hace push a la misma pull request hasta que las comprobaciones pasan.

Nunca hace push forzado, debilita una comprobación, publica, fusiona ni cierra la pull request. Si no puede terminar, se detiene y dice por qué.

## Cuando una ejecución te pregunta algo {#run-questions}

Una ejecución puede detenerse para preguntarte en lugar de adivinar, en la misión, en Pendientes, en el rail y en la ventana de la ejecución. No cuesta nada mientras espera. Las preguntas habituales:

- **Una comprobación sigue fallando**, o pasa solo a veces: prueba otra corrección, vuelve a ejecutar las comprobaciones o detén la ejecución.
- **El revisor sigue teniendo objeciones** tras las correcciones automáticas: permite una ronda más o detén la ejecución.
- **El cambio hace algo que nadie pidió** (Intent): consérvalo como requisito, revierte o vuelve a Intent.
- **Una comprobación no puede ejecutarse en este ordenador**: arregla el ordenador y ejecútala de nuevo, o deja fuera esa comprobación. Dejarla fuera hace que la entrega cuente como evidencia más débil.

Elige una opción o escribe tu propia respuesta.

## Varios repositorios

Cada repositorio tiene su propia entrega y su propia pull request, y decides sobre cada una. Si una depende de otra, entrega en orden: ir primero se rechaza con **Primero mergea los PRs de los que depende**. Aun así puedes forzarlo con **Forzar de todos modos**.

## Si una entrega está bloqueada

Lee el motivo en la tarjeta, resuélvelo y usa el botón que ofrece, como **Reintentar**. No borres el worktree de la ejecución para hacer desaparecer la tarjeta: puede contener la única copia del trabajo.
