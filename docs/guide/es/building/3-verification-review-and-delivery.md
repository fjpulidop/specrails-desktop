# Verificación, revisión y entrega

Una Spec está terminada cuando Specrails acepta su entrega, no cuando el agente lo dice. Entregar pasa por la misma puerta, en vivo o sola, y se detiene en el primer paso que falla, diciendo exactamente qué falta.

1. **Cada criterio tiene su prueba**, o una nota cuando queda a tu juicio.
2. **Una verificación completa** del contenido actual pasa, sin fallos nuevos.
3. **Una revisión independiente** contra la Spec la aprueba.
4. **Una entrega limpia**: Specrails hace commit del trabajo, sube la rama y abre una pull request en borrador.

## La prueba de cada criterio

Para cada criterio el agente deja registrado cómo se demuestra:

- **Un test**: el comando que lo pasa. Tiene que pasar al registrarlo, y otra vez sobre el contenido final.
- **Una evidencia**: un comando cuya salida lo muestra, o una captura. Specrails guarda la salida fuera de tu repositorio.
- **Una nota**, para un criterio que queda a tu juicio: dónde mirar y qué deberías ver. La entrega te la lista.

Qué test demuestra qué criterio se guarda en la Spec, no en tu código: tus tests no llevan nombres de Specrails.

## Verificación

La verificación pasa las comprobaciones del proyecto, más la prueba de cada criterio, sobre el contenido tal como está. Cada fallo llega clasificado, para que distingas lo que rompió el cambio de lo que ya estaba roto:

| Clase | Qué significa | ¿Frena la entrega? |
| --- | --- | --- |
| Un fallo de este cambio | Lo rompió el cambio | Sí |
| Ya fallaba antes | Falla igual sobre el código de partida | No; se informa |
| Pasó al segundo intento | Falló, y luego pasó al repetirlo | No; se informa |
| No pudo arrancar en esta máquina | Falta algo en este ordenador | Sí; el agente arregla la máquina |

El contenido que no ha cambiado desde la última verificación no se vuelve a verificar: el último resultado sigue valiendo. **Última verificación**, en el panel de la Spec, dice si todavía describe el contenido tal como está ahora.

Las comprobaciones del proyecto son los comandos de **Ajustes del proyecto ▸ Comandos de verificación**. Si no hay ninguno, Specrails usa las comprobaciones que encuentra en el repositorio y, si no, las que propone el agente; la entrega lo dice. Consulta [las comprobaciones y reglas de tu proyecto](../settings/7-existing-projects.md).

## Revisión

Otro agente, que no puede cambiar nada, lee la Spec con sus enmiendas y decisiones, el diff y la prueba de cada criterio. Puede empezar en cuanto el trabajo y sus tests están escritos, mientras quien lo construyó todavía lo está probando; lo que cambie después también se lee, y no se entrega nada si ese mismo contenido no pasa sus comprobaciones. Usa el modelo que el proyecto elige para las revisiones; por defecto, el proveedor y el modelo de la conversación que construye la Spec.

Responde con hallazgos (`R1`, `R2`…), cada uno ligado a un criterio, a una restricción, a algo que nadie pidió o a un defecto, y cada uno marcado como **Bloquea** o **Nota**. Bloquean dos cosas: que la Spec no se cumpla, y lo que perjudicaría a quien use el resultado, aunque ningún criterio lo mencione (un importe equivocado, un pedido hecho dos veces, algo que se pierde o que ve quien no debe, un callejón sin salida, algo inventado sobre el mundo real). También comprueba que cada prueba demuestra de verdad su criterio, que ninguna enmienda rebaja lo que se pidió, y qué tocó el cambio fuera de la Spec, como tests existentes que cambió o quitó.

Hay una revisión completa y después hasta dos rondas de revisión que miran solo lo que cambió y los hallazgos anteriores. Una nota nunca bloquea. El agente arregla antes de entregar las que se resuelven en un minuto, también cuando construye solo; las demás van a la pull request, con el motivo si dejó alguna como estaba. Si las revisiones se agotan y un hallazgo sigue bloqueando:

- **En vivo**, eliges tú: **Entregar con los hallazgos a la vista**, o seguir trabajando con el agente.
- **Sola**, el rail entrega el borrador con los hallazgos listados al principio.

## Entrega

Entregar hace commit solo del trabajo (ninguno de los archivos propios de Specrails), sube la rama de la Spec y abre una pull request en borrador en cada repositorio. Specrails escribe la descripción a partir de la Spec: cada criterio con su prueba, las decisiones, las enmiendas, los arreglos ajenos a la Spec, lo que ya fallaba, lo que solo pasó al segundo intento y lo que queda para que lo mires tú.

- El agente no inventa nada del mundo real que alguien vaya a leer. Una dirección, un número de contacto, un precio o un texto legal que nadie ha dado se queda vacío; la pull request lo dice al principio, y también se lee junto al botón **Fusionar**. Dile al agente qué es, o escríbelo tú y pulsa **Ya está puesto**.
- Un repositorio sin remoto se entrega en su rama local, y la Spec dice en cuál.
- En un repositorio que no está en GitHub se sube la rama, y esa es la entrega: no hay pull request.
- Volver a entregar después de más trabajo añade commits a la misma pull request. El historial nunca se reescribe.
- Cuando lo hayas visto y quieras otra cosa, dilo en la conversación. Entra primero en la Spec, como un criterio con tus palabras, y después se construye, se comprueba y se entrega en la misma pull request.
- Si se trabaja después de una entrega en vivo, la Spec muestra **Entregar de nuevo**. Cada entrega abre una ronda más de revisión que mira lo corregido, así un hallazgo arreglado se cierra en vez de salir como abierto.
- Después de una entrega construida sola, el rail vigila las comprobaciones de la pull request y las arregla, o un conflicto con la rama base, dentro del mismo límite. Cuando las comprobaciones pasan, el rail termina.

## Fusionar {#merging}

Una vez entregada, el panel de la Spec dice si GitHub deja entrar ya su pull request, y ofrece **Fusionar**. El agente nunca fusiona: lo haces tú, desde aquí o en GitHub.

- **Fusionar** solo se activa cuando todas las pull requests de la Spec se pueden fusionar: sus comprobaciones pasan, se fusionan limpiamente y el repositorio no pide nada más.
- Cuando confirmas, Specrails fusiona exactamente el commit cuyas comprobaciones pasaron (si se ha subido algo después, GitHub lo rechaza), antes marca como lista una pull request en borrador y usa un commit de fusión si el repositorio lo permite. La rama se conserva o se borra según diga el repositorio. La Spec se cierra en el momento.
- Mientras todavía no se puede fusionar, la fila dice por qué y vuelve a consultar GitHub cada medio minuto.
- Lo que su agente puede arreglar, el botón se lo pide, en la propia misión de la Spec: **Resolver conflictos** (la rama base ha avanzado), **Arreglar comprobaciones** (falla una comprobación) o **Poner al día** (el repositorio lo pide antes de fusionar). El agente trae la rama base con una fusión, nunca con un rebase, lo arregla y vuelve a entregar a la misma pull request; pulsar el botón es tu sí a esa entrega. Hasta que la pull request cambie, la fila dice que el agente está en ello.
- Una aprobación que pide el repositorio, u otra de sus reglas, le toca a una persona: la fila lo dice, sin botón.

Un repositorio sin remoto no tiene pull request: **Fusionar** mete la rama entregada en la rama de la que salió, aquí, en tu ordenador. Entra tal como se entregó, y no se publica nada.

- Lo que tengas sin commit se queda como está. Si tienes cambios en los mismos archivos, o un merge a medias, no se toca nada y la fila lo dice.
- Cuando antes hay algo que resolver, la fila tiene también el comando para fusionarla tú. Una rama que fusionas a mano también cierra su Spec, unos minutos después.

Una pull request fusionada en GitHub también cierra su Spec, unos minutos después. **Retirar la entrega** cierra la pull request; el trabajo se queda y la Spec espera, parada, a que la retomen.

Una pull request cerrada en GitHub sin fusionar deja paradas sus Specs unos minutos después (**Pull request cerrada**): relánzalas para abrir otra pull request, o descártalas.
