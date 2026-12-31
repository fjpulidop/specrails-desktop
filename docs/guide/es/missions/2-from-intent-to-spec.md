# Del Intent a la Spec

Di lo que quieres. El agente mira tu proyecto y lo pone por escrito como un **Intent**: qué podrás hacer y cómo sabrás que está terminado. Lees una tarjeta y pulsas un botón. Desde ese momento es una **Spec**: lo que el agente construye y contra lo que se comprueba su trabajo.

## Qué ocurre

1. **Dices lo que quieres**, con tus palabras, en una misión.
2. **El agente mira tu proyecto.** Mientras define, solo lee: no puede cambiar nada. Si tu carpeta va por detrás de la [rama de integración](../building/5-checkouts-and-ports.md) de la que se parte para construir, mira lo que hay en esa rama, y la tarjeta te lo dice.
3. **Presenta el Intent** en una tarjeta. Una fila sobre el cuadro de mensaje lo muestra, y el panel se abre solo la primera vez; **Esc** lo cierra.
4. **Auto Check lo lee** con ojos nuevos, y el agente resuelve lo que sale.
5. **Dices que sí.** No hace falta esperar a la lectura: pulsa, y sigue adelante en cuanto esté leído. Si sale algo que solo tú puedes responder, se para y te lo dice.

## Qué dice la tarjeta

| En la tarjeta | Qué te cuenta |
| --- | --- |
| El título y la primera línea | Qué podrás hacer cuando esté terminado |
| **Esto lo decides tú** | Lo que solo tú puedes responder, tres preguntas como mucho |
| **Cuando esté terminado** | Los criterios: lo que tiene que ser cierto, una línea cada uno, y cómo se comprueba |
| **Lo que haré si no dices nada** | Lo que el agente ha decidido por ti, por qué, y la otra forma de hacerlo |
| **Cómo lo verás** | Lo primero que hay que hacer para verlo funcionar |
| **Ojo** | Encima de los botones: lo que no se puede deshacer o lo que otras personas van a notar |
| **Lo que viene después** | Lo que has pedido y este Intent deja para más adelante |
| Al final, plegado | **Problema**, **Lo que dejo fuera**, **Lo que hay que respetar**, **Lo que he encontrado** en el proyecto y lo que dijo **Auto Check** |

Un Intent dice qué y por qué, nunca cómo. Si una parte del cómo te importa, dila: va en **Lo que hay que respetar**. Cuando cambia la forma de una pantalla, el agente añade un boceto sin que se lo pidas. Con varios repositorios, la tarjeta dice también cuáles cambia el trabajo.

## Responde lo que te toca

Cada pregunta trae las respuestas que encajan en tu proyecto, y un ejemplo con cifras cuando ayuda. Elige una, escribe la tuya en **Otra cosa…** o elige **Que lo decida el agente**. Lo que tu respuesta añade o quita se lee justo debajo de la pregunta. Si cambia algo que no estaba preparado, el agente lo escribe y se vuelve a leer; si das el sí mientras tanto, espera a esa lectura.

Una respuesta es **Recomendada** solo cuando la piden tus propias palabras o tu proyecto, o cuando casi cualquiera la elegiría. Si no tocas la pregunta, tu sí se queda con esa, y la tarjeta lo dice junto a los botones. Cuando cada respuesta te daría algo distinto, no hay ninguna recomendada y la pregunta te espera: hasta que la respondas, no se guarda ni se construye nada.

## Cambia lo que no te guste

- **Lo que decidió el agente**: elige la otra forma, o escribe qué quieres en su lugar. **Dejarlo como estaba** vuelve a lo que decidió el agente.
- **Un criterio**: escribe encima, quítalo o usa **Añadir un criterio**.
- **Todo lo demás**: escribe encima en la tarjeta, o díselo al agente en la conversación.

Lo que cambias a mano se vuelve a leer antes de construirlo. Si el agente reescribe algo que habías escrito tú, la tarjeta muestra lo que decía antes.

Hay criterios que solo tú puedes juzgar, como «se ve tranquilo». Dicen **A tu juicio** y nunca retienen una entrega: la entrega los enumera para que los mires.

Un Intent puede seguir en otra misión: abre una y pídelo por su número, como #12. Desde entonces está allí, y la misión de la que salió dice adónde ha ido.

## Di que sí

Una pulsación acepta la tarjeta entera y la guarda como Spec. No hay que aceptar nada de uno en uno.

- **Construir ahora**: el agente la construye en esta conversación, contigo.
- **Que se construya solo**: va a un rail, en una misión propia, y tú sigues con otra cosa. La misión donde la definiste se archiva y la nueva ocupa su lugar. Se queda si tiene algo más pendiente, y vuelve si lo deshaces. **Límites…** fija el tiempo y el dinero que puede usar como mucho.
- **Solo guardar**: para construirla otro día.

También vale decirlo en la conversación: «adelante», «déjalo construyéndose». La Spec guarda las palabras con las que dijiste que sí.

**Deshacer** retira tu sí mientras no haya nada construido. Consulta [en vivo o solo](../building/1-live-or-alone.md).

## Qué hace Auto Check

Auto Check es un segundo lector. Conoce lo que has escrito tú, pero no lo que te ha contestado el agente. Lee el Intent como lo leería un agente que tuviera que construirlo solo, y señala lo que es vago, lo que ningún criterio cubre y lo que tendría que adivinar. El agente de tu misión contesta lo que tu proyecto ya responde y corrige lo demás; lo que solo sabes tú pasa a ser una pregunta de la tarjeta. Lee dos veces como mucho, y la segunda solo lo que ha cambiado. Si no se puede leer, la tarjeta dice por qué y ofrece **Reintentar**. Cuando es algo que se pasa, como quedarse sin conexión, el sí que ya has dado sigue en pie: se vuelve a intentar solo y, en cuanto se lee, sigue adelante.

Lo que ha resuelto está al final de la tarjeta, en **Auto Check**. Si aún cambiaría algo, elige **Usar la sugerencia**, **Que lo resuelva el agente** o **Así está bien**. También puedes decir que sí con eso pendiente. Si sale mientras tu sí espera a la lectura, la tarjeta te lo enseña antes y te pide una segunda pulsación.

**Pasar Auto Check y guardarlo**, en **Más acciones** mientras quede algo, sigue sin ti: toma las respuestas recomendadas, resuelve lo señalado y guarda la Spec. No empieza a construir, y se para si queda algo que solo tú puedes responder.

## Cambios pequeños

Cuando el agente ve que hay poco que hacer, la tarjeta dice **Cambio pequeño** y es más corta. El resto está en **Detalles**, que dice cuántas decisiones ha tomado el agente por ti. Se lee una vez y se construye con menos ceremonia, pero con las mismas garantías: su propia copia, una prueba de cada criterio, una revisión independiente y una pull request. **Mirarlo más a fondo** lo trata como a cualquier otro.

## Un plan de varias Specs

Para algo más grande, el agente define la primera parte, una que puedas usar en cuanto esté terminada, y apunta en **Lo que viene después** todo lo demás que has nombrado. Con **Definir también esto**, debajo de esa lista, el agente escribe el resto y tienes un plan: varios Intents en orden, empezando por el que tienes delante, tal como lo dejaste. Ese lo puedes aceptar sin esperar a los demás. Una sola tarjeta muestra los pasos del plan, cada uno con lo que podrás hacer cuando esté terminado, y lo que tienes que decidir para empezar. Lo que preguntan los pasos siguientes y lo que ha decidido el agente ocupan una línea cada uno, que se abre. Abre un paso para leerlo entero o para cambiarlo. Lo que preguntan varios pasos se pregunta una sola vez.

**Construir el plan** lo acepta y empieza por el primer paso, aquí contigo; los demás siguen solos, uno detrás de otro, como una [cadena](../building/4-chains.md). El que aún necesite una respuesta tuya la espera cuando le toca. **Que se construya solo** los construye todos sin ti, y **Solo guardar** los deja guardados.

## Specs sin conversación

Un asistente conectado por [MCP](../integrations/5-mcp-server.md) también puede presentar un Intent. Se lee igual, y el sí sigue siendo tuyo. Una Spec antigua sin criterios se abre como Intent la primera vez que la construyes.
