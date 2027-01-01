# La app complementaria móvil {#mobile-companion}

Specrails Companion es la app para móvil y tableta de tu Specrails Desktop. Desde ella sigues y guías misiones, defines y guardas Specs, las construyes en vivo o las lanzas en un rail, respondes a lo que te necesita y vigilas tu gasto. Es un mando para tu propio Desktop: el trabajo sigue ejecutándose en tu ordenador.

Esta página trata de cómo emparejarla con un ordenador. También puedes [entrar a través de la nube](../cloud/4-phone-and-notices.md): no hay nada que emparejar, lee tus proyectos aunque todos los ordenadores estén apagados y te avisa cuando algo te necesita, aunque la app esté cerrada.

## Antes de empezar

- **Usa el último Specrails Desktop.** La app necesita un Desktop reciente. Con uno más antiguo muestra **Actualiza Specrails Desktop**: actualiza Desktop (**Ajustes ▸ Actualizaciones**) y vuelve a comprobarlo.
- **Abre la app.** En el móvil, ve a specrails.dev/companion-app y añádela a tu pantalla de inicio.
- **¿Solo quieres echar un vistazo?** Abre la demo. Tiene datos de ejemplo y todas las pantallas, pero sus acciones solo responden que la demo es para mirar.

## Empareja el móvil

El emparejamiento usa dos códigos QR, así que no tienes que teclear nada:

1. En Desktop, pulsa **Companion** en la barra de título (abre **Ajustes ▸ Móvil**). **Activa** el acceso móvil y elige **Emparejar companion web**. Aparece un código QR.
2. En la app del móvil, elige **Conectar con Desktop** y escanéalo. El móvil muestra entonces su propio código QR.
3. En Desktop, pulsa **Escanear código del móvil** y pon el móvil delante de la cámara de tu ordenador. Desktop muestra **✓ Emparejado**.

Si alguna cámara no funciona, empareja con un código. En Desktop elige **Emparejar con un código**: aparece un código de 8 caracteres, válido tres minutos y una sola vez. En el móvil elige **Emparejar con un código** y escríbelo. Las dos pantallas muestran entonces el mismo número de 4 cifras: comprueba que coinciden y pulsa **Emparejar** en Desktop. Si el número de Desktop no es el que muestra tu móvil, pulsa **Rechazar**. En Windows, permite Specrails en las redes privadas si el cortafuegos lo pregunta.

Puedes emparejar un mismo móvil con varios Desktop, por ejemplo el Mac del trabajo y el de casa. En la app, **Ajustes ▸ Desktops emparejados** los lista: toca uno para cambiar a él.

## Muévete por la app

- **El menú.** Toca el botón redondo de arriba a la izquierda o desliza hacia la derecha en la primera pantalla. Contiene **Requiere tu atención**, tus **Proyectos**, tus misiones **Recientes** y **Ver todo**. Abajo están **Ajustes**, **Buscar** y **Nueva misión**.
- **Buscar.** **Buscar**, en el menú, encuentra misiones (títulos y mensajes), Specs, archivos y proyectos, agrupados por tipo.
- **Atrás y Adelante.** Desliza a la derecha para volver atrás y a la izquierda para ir hacia delante, como en un navegador. Mientras deslizas, la pantalla a la que vas asoma por debajo.
- **Inicio.** **¿En qué trabajamos?** Elige debajo un proyecto y un modelo, describe la misión y envíala. Encima, la tarjeta **Requiere tu atención** lista lo que te espera.

## Qué puedes hacer desde el móvil

### Misiones

En una misión puedes:

- ver la respuesta mientras el agente la escribe, y qué está haciendo mientras tanto: sobre el cuadro de mensaje, el primer botón es la Spec de la misión (en qué punto está y qué falta), y otros abren su plan y sus agentes;
- enviar un mensaje mientras trabaja: espera en **En cola para el siguiente turno**, donde puedes editarlo, **Guiar ahora** o quitarlo. Sin conexión, sale solo cuando vuelve la conexión;
- adjuntar una foto o un archivo con **+**;
- ver las apps que arrancó el agente, con la dirección para abrirlas en tu red.

Bajo cada respuesta del agente tienes **Copiar** y **Bifurcar desde aquí**. Una bifurcación es una misión nueva con la conversación hasta ese punto. El menú **…** de la misión tiene **Bifurcar en una misión nueva**, **Renombrar**, **Añadir a favoritas**, **Archivar** y **Mover a la papelera** (con **Deshacer**). Las favoritas son las mismas que muestra Desktop.

### Una Spec

La pantalla de la Spec se abre desde su botón en el chat, desde el tablero o desde los rails. Hace lo mismo que el panel de la Spec en Desktop:

- **Mientras es un Intent**: léelo, responde lo que te toca decidir, cambia lo que quieras y di que sí una sola vez: **Construir ahora**, **Que se construya solo** o **Solo guardar**. El texto que contiene una ruta de tu ordenador no se puede editar en el móvil: cámbialo en Desktop.
- **Guardada**: constrúyela ahora, o deja que se construya sola con su límite.
- **En construcción**: cada criterio con su prueba, lo que falta antes de la entrega, la última verificación, la revisión, las decisiones, las reglas y lo que hizo el supervisor. Cada cosa que te espera es una tarjeta con su decisión.
- **Entregada**: al pie de la pantalla, siempre a la vista mientras recorres la Spec, si GitHub deja entrar ya su pull request, con **Fusionar**; cuando su agente puede arreglarlo, **Resolver conflictos**, **Arreglar comprobaciones** o **Poner al día**. Consulta [fusionar](../building/3-verification-review-and-delivery.md#merging).

Las reglas de **La máquina** y **Lo que solo tiene una persona** se muestran en el móvil, pero se cambian en Desktop.

### Tablero, rails y cadenas

La barra inferior de una misión cambia entre el chat, **Tablero** y **Analíticas**. En **Tablero**, cada tarjeta muestra el estado de su Spec. **Rails** lista las Specs que el agente construye solo, con el tiempo y el gasto frente a su límite, y qué esperan las que están en pausa. Las cadenas aparecen encima: lanza una con quién construye sus Specs y un límite para todas ellas, **Pausar**, **Lanzar de nuevo** y, cuando haya terminado, **Fusionar**. Ordenar, renombrar y deshacer una cadena se hace en Desktop.

### Requiere tu atención

**Requiere tu atención** agrupa por proyecto todo lo que te espera, como hace [Pendientes](../getting-started/7-the-inbox.md) en Desktop. Puedes posponer una fila o marcarla como hecha; Desktop ve lo mismo. Cuando las Specs de tus rails esperan a que inicies sesión, la fila dice en qué servicio y en qué ordenador. Lo haces allí, y ellas siguen por su cuenta.

### Opciones del proyecto

El menú **…** de un proyecto abre sus ajustes, **Código** (los archivos del proyecto) y **Papelera**. **Papelera** guarda las misiones y Specs eliminadas; **Restaurar** recupera una. Borrar definitivamente se hace en Desktop.

**Analíticas** muestra el gasto en IA y su tendencia, y los tokens, para 7, 30 o 90 días y por proveedor.

### Tabletas

En una pantalla ancha, las misiones muestran la lista junto a la conversación, y dos misiones lado a lado. Con teclado, **⌘↵** envía, **Esc** vuelve atrás y **⌘1–3** cambia de sección.

### Claro u oscuro

**Ajustes ▸ Apariencia ▸ Tema**, en la app, tiene **Sistema**, **Claro** y **Oscuro**.

## Permisos

El móvil sigue las mismas reglas que el [servidor MCP](5-mcp-server.md) de Desktop. **Ajustes ▸ MCP** en Desktop decide lo que puede hacer: hacer cambios, gastar dinero en trabajo de IA o dar pasos que no se pueden deshacer. Si una acción está desactivada, el móvil lo dice.

Al lanzar una Spec en un rail, o una cadena, ves antes su límite de tiempo y de dinero. Escribir a un agente también gasta, y no pregunta. Un paso que no se puede deshacer muestra exactamente lo que hará y espera tu **Sí**.

En **Ajustes ▸ Móvil** de Desktop puedes limitar un dispositivo emparejado a algunos proyectos. Ese dispositivo conserva las Specs, los rails y Requiere tu atención de esos proyectos. Las misiones necesitan acceso a todos los proyectos.

## Fuera de tu Wi-Fi

Un móvil emparejado habla directamente con tu ordenador, por una conexión cifrada. Así, tus misiones, Specs y código nunca pasan por un servidor nuestro.

Solo emparejar con un código y reconectar usan uno: el móvil y Desktop se encuentran a través de un pequeño buzón en specrails.dev. Contiene los datos de la conexión (direcciones de red e identificadores de dispositivo), que caducan a los 60 segundos, y nada sobre tus proyectos.

En la misma Wi-Fi funciona sin más. Fuera de casa, pon los dos dispositivos en la misma red privada, por ejemplo con **Tailscale**: instálalo en el ordenador y en el móvil e inicia sesión con la misma cuenta.

Aun sin una red privada, el móvil puede leer tus proyectos y pedir cosas a tus ordenadores [a través de la nube](../cloud/4-phone-and-notices.md).

## Si algo falla

- **No se empareja o no se reconecta.** Comprueba que los dos dispositivos están en la misma Wi-Fi o en la misma red privada, y que la red no aísla los dispositivos entre sí. Asegúrate de que Desktop está abierto y de que **Ajustes ▸ Móvil** muestra el acceso activado. Después vuelve a abrir la pantalla de emparejamiento para obtener un QR nuevo.
- **Muestra Actualiza Specrails Desktop.** Actualiza Desktop en tu ordenador y vuelve a comprobarlo.
- **Una acción dice que está desactivada.** Actívala en **Ajustes ▸ MCP** de Desktop.
- **Falta un proyecto.** Puede que el dispositivo esté limitado a algunos proyectos en **Ajustes ▸ Móvil** de Desktop.

## Conviene saber

- **Avisos con la app abierta.** El móvil te avisa, en cualquier proyecto, cuando un rail entrega, se detiene (con la regla que lo detuvo) o pide enmendar un criterio, y cuando algo te necesita. Con la app cerrada, emparejar el móvil no basta para que llegue ninguno.
- **Los avisos con la app cerrada** llegan [a través de la nube](../cloud/4-phone-and-notices.md#notices), si entras con tu cuenta en el móvil y los activas.
- **Mantén Desktop en marcha.** Un móvil emparejado habla con un Desktop en marcha. Si tu ordenador entra en reposo o Desktop se cierra, las actualizaciones en vivo se pausan hasta que vuelva. [Mantener el ordenador despierto](../insights/4-background-processes.md) lo evita.
- **En el móvil no se ejecuta nada.** Los repositorios, las sesiones de los proveedores y el trabajo de los agentes se quedan en tu ordenador.
