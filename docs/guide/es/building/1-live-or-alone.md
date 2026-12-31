# Construye una Spec en vivo o sola

Un agente construye una Spec, desde el principio hasta la entrega, en la propia conversación de la Spec. Trabaja en su propia copia del código, en su propia rama, nunca en la carpeta de tu proyecto. Puede leer, planificar, escribir código, arrancar el proyecto y sus tests, y usar subagentes. Lo que cambia es si tú estás delante.

## En vivo

Elige **Construir ahora**, en el Intent o en una Spec guardada. Te quedas en la conversación (el panel dice **Contigo**) y el agente te pregunta antes de:

- enmendar un criterio,
- arreglar algo ajeno a la Spec,
- abrir la pull request: cuando todo pasa, **Todo pasa. ¿La entrego?** espera a que pulses **Entregar**.

Pregunta las dudas que cambiarían el resultado. Lo que pides por el camino entra en la Spec con tus palabras, y se comprueba como lo demás. Por defecto no hay límite de tiempo ni de gasto: tú estás mirando.

## Sola, en un rail

Elige **Que se construya solo**. Un Intent va directo a un rail con las reglas del proyecto; **Límites…** te las enseña antes. En una Spec guardada, **Que se construya sola…** abre el diálogo: el **límite** de la Spec (el tiempo máximo que puede trabajar el agente y lo máximo que puede gastar) y las demás reglas en **Más reglas**. **Lanzar** la pone en marcha (el panel dice **En un rail**).

Si tienes más de un ordenador y el proyecto está en un perfil en la nube, el diálogo tiene además **Dónde**: este ordenador u [otro de los tuyos](../cloud/3-ask-another-computer.md#where).

No hay nadie delante, así que el agente no pregunta: decide y deja registrado por qué, arregla lo que se interponga entre él y la entrega, y entrega por su cuenta. Un **supervisor** lo mantiene en marcha dentro de las [reglas](2-rules-and-limits.md) de la Spec:

- Un turno que acaba sin entrega: le dice al agente que siga.
- Casi todo el límite gastado: le dice al agente que vaya a la entrega.
- El mismo fallo una y otra vez: primero un aviso para que cambie de enfoque, después una parada.
- El agente no puede ni trabajar (el proveedor te pide que inicies sesión, o su programa no arranca): se para tras dos o tres intentos, y la Spec te dice por qué.
- El límite de uso del proveedor, una conexión perdida o un [límite de gasto](../insights/1-spend-and-limits.md#daily-budget) agotado: espera y continúa. El tiempo de espera no cuenta.
- La app se reinicia: el rail continúa.
- Después de la entrega, las comprobaciones de la pull request fallan o ya no se fusiona limpiamente: despierta al agente para que lo arregle.

**Lo que hizo el supervisor**, en el panel de la Spec, lista cada una de estas cosas, una línea cada una.

Solo trabajan a la vez un número limitado de rails; el resto muestra **Esperando para empezar** hasta que queda una plaza libre.

## Cambia de uno a otro

- **De en vivo a sola**: **Que siga solo…**. La misma conversación, la misma copia; el agente sigue sin preguntar.
- **De sola a en vivo**: escribe en su conversación, o elige **Trabajar con él en vivo**. El supervisor deja de empujar y el agente te responde.

## Cuando un rail se para

Una Spec construida sola solo se para cuando una regla la para, o cuando necesita algo que solo tiene una persona (una clave, una cuenta, un permiso). Se para limpiamente: el agente deja registrado dónde está, el trabajo se queda en su copia y la Spec dice **Parada por** y la regla. Aparece en Pendientes, con tres opciones:

- **Retomarla en vivo**: sigue con el agente en la conversación.
- **Relanzar con más margen…**: dale lo que le faltaba, como un límite más alto, y lánzala de nuevo. Sigue donde se paró: el mismo trabajo, las mismas decisiones y los mismos hallazgos.
- **Descartar**: abandona la Spec. Su trabajo se queda y se puede restaurar.

## La lista de rails {#rails-list}

**Rails** lista cada Spec que el agente construye solo: en la mitad derecha del Tablero, y en el panel lateral de una misión. Cada fila muestra su estado (**Esperando para empezar**, **Trabajando sola**, **Entregando**, **Vigilando las comprobaciones**, en pausa por un límite de uso, la conexión o un límite de gasto, **Entregada** o **Parada**), el tiempo y el gasto frente a su límite, y la última línea del supervisor. Haz clic en una fila para abrir su conversación. Una Spec de una cadena aparece, en cambio, en la tarjeta de su cadena, con los mismos datos.
La lista tiene dos pestañas. En **Activos** está lo que sigue en curso, te espera o queda por fusionar, y los planes sin lanzar. En **Archivados** está lo completado o cancelado, con lo más reciente arriba: haz clic en una cadena para ver sus Specs. Todo pasa de una a otra por sí solo.


Cuando un rail entrega o se para, o pide enmendar un criterio, recibes una notificación en el escritorio, y en tu móvil mientras Companion está abierto.

Con Companion cerrado, tu móvil puede avisarte [a través de la nube](../cloud/4-phone-and-notices.md#notices).
