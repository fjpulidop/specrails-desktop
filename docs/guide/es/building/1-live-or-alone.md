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
- Falta por ahora algo que el agente necesita, como la conexión o margen en el plan del proveedor: espera, lo sigue intentando y continúa por su cuenta.
- La app se reinicia: el rail continúa.
- Después de la entrega, las comprobaciones de la pull request fallan o ya no se fusiona limpiamente: despierta al agente para que lo arregle.

**Lo que hizo el supervisor**, en el panel de la Spec, lista cada una de estas cosas, una línea cada una.

Trabajan dos rails a la vez, salvo que elijas otro número, hasta cuatro, en **Rails a la vez** (**Ajustes**). El resto muestra **Esperando plaza** hasta que queda una libre.

## Mientras un rail espera {#waits}

Lo que es pasajero no para una Spec. Muestra **En pausa** y por qué, con la hora de su próximo intento, y sigue por su cuenta en cuanto su agente recibe respuesta:

| Qué dice | Qué espera |
| --- | --- |
| **En pausa: límite de uso** | Margen en el plan del proveedor |
| **En pausa: sin conexión** | La red |
| **En pausa: el servicio no responde** | El servicio del proveedor |
| **En pausa: falta iniciar sesión** | Tu sesión: [Pendientes](../getting-started/7-the-inbox.md) dice qué hacer |
| **En pausa: el agente falla** | Que su agente vuelva a funcionar. Si tarda media hora, Pendientes te avisa |
| **En pausa: límite de gasto** | Que se renueve un [límite de gasto](../insights/1-spend-and-limits.md#daily-budget), o que lo subas |

Vuelve a intentarlo al cabo de un minuto, después cada vez más espaciado, y como mínimo cada media hora. Una Spec lo intenta por todas las que esperan lo mismo. **Reintentar** lo intenta en el momento.

El tiempo de espera no cuenta para el límite, ni tampoco las horas que tu ordenador pasa en reposo. Mientras espera algo que vuelve solo, Specrails mantiene el ordenador despierto, seis horas como mucho. Un portátil con la tapa cerrada entra en reposo igualmente, y los rails siguen cuando lo abres.

Una Spec terminada que no se puede entregar, porque no hay conexión o porque Git te pide iniciar sesión, conserva su trabajo y se entrega en cuanto se puede.

## Cambia de uno a otro

- **De en vivo a sola**: **Que siga solo…**. La misma conversación, la misma copia; el agente sigue sin preguntar.
- **De sola a en vivo**: escribe en su conversación, o elige **Trabajar con él en vivo**. El supervisor deja de empujar y el agente te responde. Si solo escribes, y nadie vuelve a escribir durante media hora, el agente sigue solo; con **Trabajar con él en vivo** se queda contigo.

## Cuando un rail se para

Una Spec construida sola solo se para cuando una regla la para, o cuando necesita algo que solo tiene una persona (una clave, una cuenta, un permiso). Se para limpiamente: el agente deja registrado dónde está, el trabajo se queda en su copia y la Spec dice **Parada por** y la regla. Si falló su último turno, dice también qué respondió el proveedor. Aparece en Pendientes, con tres opciones:

- **Retomarla en vivo**: sigue con el agente en la conversación.
- **Relanzar con más margen…**: dale lo que le faltaba, como un límite más alto, y lánzala de nuevo. Sigue donde se paró: el mismo trabajo, las mismas decisiones y los mismos hallazgos.
- **Descartar**: abandona la Spec. Su trabajo se queda y se puede restaurar.

## La lista de rails {#rails-list}

**Rails** lista cada Spec que el agente construye solo: en la mitad derecha del Tablero, y en el panel lateral de una misión. Cada fila muestra su estado (**Esperando plaza**, **Trabajando sola**, **Entregando**, **Vigilando las comprobaciones**, **En pausa** y por qué, con **Reintentar**, **Entregada** o **Parada**), el tiempo y el gasto frente a su límite, y la última línea del supervisor. Haz clic en una fila para abrir su conversación. Una Spec de una cadena aparece, en cambio, en la tarjeta de su cadena, con los mismos datos.
La lista tiene dos pestañas. En **Activos** está lo que sigue en curso, te espera o queda por fusionar, y los planes sin lanzar. En **Archivados** está lo completado o cancelado, con lo más reciente arriba: haz clic en una cadena para ver sus Specs. Todo pasa de una a otra por sí solo.

Cuando un rail entrega o se para, pide enmendar un criterio o necesita que inicies sesión, recibes una notificación en el escritorio, y en tu móvil mientras Companion está abierta.

Con Companion cerrado, tu móvil puede avisarte [a través de la nube](../cloud/4-phone-and-notices.md#notices).
