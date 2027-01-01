# Cadenas

Una cadena son varias Specs guardadas, en orden, lanzadas a la vez. Se construyen una detrás de otra en una rama y terminan en una sola pull request, con una sección para cada Spec.

## Crea una cadena

- **Desde un plan.** En una misión, el agente puede presentar varios Intents en orden. **Construir el plan** los acepta todos y empieza por el primero, allí contigo; los demás siguen como una cadena. **Que se construya solo** los construye todos en un rail, y **Solo guardar** deja la cadena lista para lanzarse.
- **A mano.** En una Spec guardada, elige **Añadir a una cadena…** y luego una **Cadena** o una **Cadena nueva** con su nombre.

Las cadenas aparecen encima de los [rails](1-live-or-alone.md#rails-list), cada una como una tarjeta: sus Specs en orden, cuántas están terminadas y cómo va (**Guardada**, **Trabajando**, **Esperando sus comprobaciones**, **Necesita tu respuesta**, **Una Spec se ha parado**, **En pausa** o **Terminada**). Cada Spec muestra su lugar, como **2/3**, y la que espera dice **Espera a #12**. Una Spec en un rail muestra en su fila lo que muestra la lista de rails (cómo va su rail, la última línea del supervisor, el tiempo y el gasto), y no se vuelve a listar debajo.

En la tarjeta puedes **Renombrar** la cadena, **Subir** o **Bajar** una Spec, **Sacar de la cadena** una Spec, o **Deshacer** la cadena: sus Specs se quedan como están, cada una por su cuenta.

## Lánzala

**Construir el plan…** abre una sola hoja con quién construye sus Specs y las reglas de cada Spec que todavía no ha empezado. **Quién construye sus Specs** parte del agente de la misión que planificó la cadena (su proveedor, su modelo y su esfuerzo), o del agente del proyecto si la cadena se hizo a mano; cámbialo como lo harías en una misión. No hay límite para toda la cadena: cada Spec tiene el suyo. Después:

- Cada Spec la construye sola un agente nuevo que recibe solo esa Spec, en su propia conversación.
- La siguiente empieza cuando la anterior está entregada y pasan sus comprobaciones (o no tiene ninguna). No espera a que la fusiones.
- Todas comparten la misma copia y la misma rama, así que no se reinstala nada entre una y otra. Lo que una Spec dejó sin confirmar se aparta en una rama propia antes de que empiece la siguiente.
- Cada Spec pasa su propia puerta: sus pruebas, una verificación de todo y una revisión de lo que cambió.
- Un solo ordenador construye toda la cadena. En un proyecto de un perfil en la nube, [eliges cuál](../cloud/3-ask-another-computer.md#where).

Una cadena mantiene su orden. Empezar su primera Spec por su cuenta, en vivo o en un rail, también pone en marcha la cadena: las siguientes Specs van detrás, en la misma rama. Una Spec posterior dice detrás de cuál va en lugar de ofrecer empezarla, y una vez que la cadena está en marcha, es ella la que arranca cada Spec.

## Cuando algo se interpone

- **Una Spec se para**: las de detrás esperan; una cadena nunca se salta ninguna. Retómala o relánzala; en cuanto se entrega, la cadena sigue sola. Si la descartas, su trabajo se aparta en una rama propia y la cadena sigue desde donde estaba.
- **Necesita tu respuesta**: la Spec siguiente todavía es un Intent, porque diste el sí al plan antes de responder lo que pregunta. Respóndelo en su tarjeta y la cadena sigue.
- **Una Spec espera** algo que vuelve, como la conexión: la cadena dice **En pausa** y [por qué](1-live-or-alone.md#waits), y sigue con ella por su cuenta.
- **Pausar** impide que empiecen Specs nuevas. La que ya está trabajando sigue. **Lanzar de nuevo** reanuda la cadena.
- Escribir en la conversación de la Spec que se está construyendo la pasa a en vivo, como siempre; la cadena la espera.

## Fusiónala

La misión donde se definió el plan dice cómo va y cuándo ha terminado: encima del cuadro de mensaje, con lo que queda por fusionar. También sale en [Pendientes](../getting-started/7-the-inbox.md), una vez.

Cuando han terminado todas sus Specs, la tarjeta ofrece **Fusionar** para la pull request que comparten, o para su rama si el repositorio no tiene remoto, y también el panel de cada una de sus Specs: consulta [fusionar](3-verification-review-and-delivery.md#merging). Hasta entonces, una Spec entregada de la cadena dice que se fusiona con su cadena. Cuando entra, se cierran todas sus Specs.

Si la pull request de la cadena se cierra sin fusionar, la cadena se para (**Parada · Pull request cerrada**): **Relanzar la cadena** vuelve a construir sus Specs, en orden, en una pull request nueva, y **Descartar la cadena** la abandona y la pasa a **Archivados**.
