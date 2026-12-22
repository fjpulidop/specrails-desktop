# Del Intent a la Spec

Antes de construir nada, el agente pone por escrito lo que quieres como un **Intent**. Cuando está completo y lo has aceptado, lo guardas como **Spec**: desde ese momento es lo que el agente construye, y sus criterios solo cambian mediante una enmienda.

## La tarjeta del Intent

Cuando el agente te ha entendido, presenta el Intent. Una fila sobre el cuadro de mensaje lo muestra, y el **panel de la Spec** se abre solo la primera vez. Puedes corregir cada campo a mano, o diciéndoselo al agente.

| Campo | Qué contiene |
| --- | --- |
| **Título** | Una línea que lo nombre |
| **Problema** | Por qué vale la pena hacerlo |
| **Resultado** | Qué será cierto cuando esté hecho |
| **Criterios** | Cada uno, algo que cualquiera puede mirar y responder sí o no |
| **Restricciones** | Lo que hay que respetar: técnica, compatibilidad, estilo |
| **Fuera de alcance** | Lo que no se debe tocar |
| **Preguntas abiertas** | Lo que el agente no pudo resolver leyendo el código |
| **Repositorios** | Con varios repositorios: los que cambia su trabajo |

Un Intent dice qué y por qué, nunca cómo. El cómo es cosa del agente. Si necesitas imponer parte del cómo, ponlo en **Restricciones**. En un proyecto con varios repositorios, **Repositorios** dice cuáles cambia su trabajo. El agente los detecta leyendo el código; tú los corriges en el Intent, o en la Spec guardada hasta que se construya. Sin ellos no se guarda ni se construye.

## Acepta los criterios

Los criterios son tuyos. El agente propone su redacción, marcada como **Redactado por el agente**; ninguno cuenta hasta que lo aceptas con **Aceptar** (**Aceptar los N pendientes** los acepta todos). Puedes cambiarlos, quitarlos o **Añadir un criterio**.

Cada criterio es de un tipo:

- **Comprobable**: una prueba o alguna evidencia lo demostrará.
- **A tu juicio**: solo tú puedes decir si se cumple, por ejemplo «se ve tranquilo». Nunca retiene una entrega; la entrega lo enumera para que lo mires.

## Resuelve las preguntas abiertas

Responde cada pregunta, o elige **Decide tú**: el agente decidirá mientras construye y dejará constancia del porqué.

## Compruébalo con un lector nuevo

Antes de guardarlo, Specrails da el Intent a un lector nuevo: otro modelo que no ha visto tu conversación, tal como lo recibiría un agente que lo construyera solo. El lector señala los criterios vagos, las partes del resultado que ningún criterio cubre y todo lo que tendría que adivinar. Puede sugerir dividir un Intent que contiene dos resultados independientes.

Cada señal aparece junto a lo que afecta. **Usar la sugerencia**, **Añadir como criterio**, reescríbelo tú, o elige **Así está bien**. Una señal que hace una pregunta tiene su propio hueco para responder: escribe tu respuesta o elige **Déjaselo al agente**. En los dos casos pasa a ser una de las preguntas abiertas. El agente de la conversación ve las mismas señales y puede ayudar a resolverlas. **Comprobar con un lector nuevo** lo lee de nuevo; después de la primera lectura, solo se lee lo que ha cambiado.

## Deja que lo haga Auto Check

**Auto Check** lo resuelve todo por ti, pasada tras pasada, hasta guardar la Spec. Acepta los criterios, deja todas las preguntas al agente, usa las sugerencias del lector y hace que se vuelva a leer lo que ha cambiado. El botón muestra por qué pasada va. Hace como máximo 4 pasadas, y cada una es una llamada al modelo de la misión.

Necesita un título, un problema, un resultado y al menos un criterio (y los repositorios, si hay varios). **Parar** lo detiene, y editar el Intent también; lo que ya había resuelto se queda. Si algo no se puede resolver sin ti, se para y te lo dice. Al terminar enumera los criterios que reescribió o añadió y las preguntas que dejó al agente: míralos antes de construir, porque aún no los has leído.

En un plan con varios Intents, **Auto Check de los N** hace lo mismo con todos, en orden, y guarda cada uno. Si uno te necesita, lo deja y sigue con el siguiente; **Parar** detiene todo el recorrido. Al final, cada fila dice qué se resolvió en esa Spec. Nunca lanza el plan.

## Guárdalo

**Antes de poder guardarlo** enumera lo que falta: un título, un problema, un resultado, al menos un criterio, criterios a la espera de que los aceptes, preguntas ni respondidas ni dejadas al agente, y señales del lector sin resolver. Cuando no falta nada, **Guardar como Spec**.

Una Spec guardada recibe su número y aparece en el Tablero. Después constrúyela: **Construirla en vivo** o **Lanzar en un rail…**. Consulta [en vivo o solo](../building/1-live-or-alone.md). O déjala guardada y constrúyela más tarde.

## Un plan de varias Specs

Para algo más grande, el agente puede presentar varios Intents en orden: un plan. Una franja sobre el cuadro de mensaje lo muestra (**Plan de N Specs**). Cada Intent se acepta, se lee y se guarda como cualquier otro. Cuando están todos guardados, el plan se puede lanzar como una [cadena](../building/4-chains.md).

## Specs sin conversación

Un asistente conectado por [MCP](../integrations/5-mcp-server.md) también puede presentar un Intent. Pasa por las mismas comprobaciones, y guardarlo sigue siendo cosa tuya. Una Spec antigua sin criterios se abre como Intent la primera vez que la construyes.
