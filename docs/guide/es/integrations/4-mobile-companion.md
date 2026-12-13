# La app complementaria móvil {#mobile-companion}

Specrails Companion es la app para móvil y tableta de tu Specrails Desktop. Desde ella decides entregas, respondes a lo que te necesita, sigues y guías misiones mientras el agente escribe, recuperas ejecuciones y lanzas el siguiente trabajo. Es un mando para tu propio Desktop: el trabajo sigue ejecutándose en tu ordenador.

## Antes de empezar

- **Usa el último Specrails Desktop.** La app necesita un Desktop reciente. Con uno más antiguo muestra **Actualiza Specrails Desktop**: actualiza Desktop (**Ajustes ▸ Actualizaciones**) y vuelve a comprobarlo.
- **Abre la app.** En el móvil, ve a specrails.dev/companion-app y añádela a tu pantalla de inicio.
- **¿Solo quieres echar un vistazo?** Abre la demo. Tiene datos de ejemplo y todas las pantallas, pero sus acciones solo responden que la demo es para mirar.

## Empareja el móvil

El emparejamiento usa dos códigos QR, así que no tienes que teclear nada:

1. En Desktop, pulsa **Companion** en la barra de título (abre **Ajustes ▸ Móvil**). **Activa** el acceso móvil y elige **Emparejar companion web**. Aparece un código QR.
2. En la app del móvil, elige **Conectar con Desktop** y escanéalo. El móvil muestra entonces su propio código QR.
3. En Desktop, pulsa **Escanear código del teléfono** y pon el móvil delante de la cámara de tu ordenador. Desktop muestra **✓ Emparejado**.

Si alguna cámara no funciona, empareja con un código. En Desktop elige **Emparejar con un código**: aparece un código de 8 caracteres, válido tres minutos y una sola vez. En el móvil elige **Vincular con un código** y escríbelo. Las dos pantallas muestran entonces el mismo número de 4 cifras: comprueba que coinciden y pulsa **Emparejar** en Desktop. Si el número de Desktop no es el que muestra tu móvil, pulsa **Rechazar**. En Windows, permite Specrails en las redes privadas si el cortafuegos lo pregunta.

Puedes emparejar un mismo móvil con varios Desktop, por ejemplo el Mac del trabajo y el de casa. En la app, **Ajustes ▸ Desktops emparejados** los lista, y el título de Inicio cambia entre ellos.

## Muévete por la app

- **El menú.** Toca el botón redondo de arriba a la izquierda o desliza hacia la derecha en la primera pantalla. Contiene **Requiere tu atención**, tus **Proyectos**, tus misiones **Recientes** y **Ver todo**. Abajo están **Ajustes**, **Buscar** y **Nueva misión**.
- **Buscar.** **Buscar**, en el menú, encuentra misiones (títulos y mensajes), specs, ejecuciones, archivos y proyectos, agrupados por tipo.
- **Atrás y Adelante.** Desliza a la derecha para volver atrás y a la izquierda para ir hacia delante, como en un navegador. Mientras deslizas, la pantalla a la que vas asoma por debajo.
- **Inicio.** **¿En qué trabajamos?** Elige debajo un proyecto y un modelo, describe la misión y envíala. Encima, la tarjeta **Requiere tu atención** lista las decisiones que te esperan: preguntas de agentes y revisiones listas.

## Qué puedes hacer desde el móvil

### Inicio

**Tras reiniciarse Desktop.** Si Desktop se reinició con trabajo en marcha, una tarjeta dice qué se interrumpió. **Reanudar misiones** muestra antes el coste; **Cerrar** las deja como están. Una ejecución interrumpida se abre en su propia pantalla.

### Misiones

En una misión puedes:

- ver la respuesta mientras el agente la escribe, y qué está haciendo mientras tanto: sobre la caja de mensaje, una píldora dice su paso actual y otras abren su plan y sus agentes, si los tiene;
- enviar un mensaje mientras trabaja: espera en **En cola para el siguiente turno**, donde puedes editarlo, **Orientar ahora** o quitarlo. Sin conexión, sale solo cuando vuelve la conexión;
- adjuntar una foto o un archivo con **+**;
- decidir sus tarjetas: crear la spec, asignarla, construirla en Intent o en un rail, arreglar la CI de la PR, volver a lanzar una ejecución fallida o decidir ahí mismo la entrega (fusionar, publicar la PR, pedir cambios o descartar);
- ver las apps que arrancó el agente, con la dirección para abrirlas en tu red;
- continuar tras un límite de uso, o pausar o entregar su Intent.

Bajo cada respuesta del agente tienes **Copiar** y **Bifurcar desde aquí**. Una bifurcación es una misión nueva con la conversación hasta ese punto. Se abre al momento, y una línea **Creada a partir de**, donde termina el historial copiado, enlaza con la original. El menú **…** de la misión tiene **Bifurcar en una misión nueva**, **Renombrar**, **Añadir a favoritas**, **Archivar** y **Mover a la papelera** (con **Deshacer**). Las favoritas son las mismas que muestra Desktop.

### Tablero y rails

La barra inferior de una misión cambia entre el chat, **Tablero** y **Analíticas**. **Tablero** tiene dos pestañas, **Specs** y **Rails**.

- **Specs.** Crea specs (rápidas, de exploración o escritas a mano), edítalas, adjunta una foto, muévelas a un rail o elimínalas. Una spec muestra su texto completo y sus criterios de aceptación.
- **Notas para el siguiente lanzamiento.** En una spec, **Añadir nota** le dice al agente qué cambiar la próxima vez que se ejecute esa spec. Puedes apartar una nota y **Volver a usar** más tarde.
- **Rails.** Cada rail muestra su loop, su motor y sus specs, con **Lanzar** y Cancelar. Cuando hay dos o más listos, **Lanzar todos los rails** los arranca a la vez. Antes ves la previsión de coste de Desktop.

### Ejecuciones

Una ejecución se abre con su resultado: dónde se detuvo y por qué. Debajo están las formas de recuperarla que propone Desktop, y la recomendada va primero, con lo que hará. Por ejemplo:

- **Continuar** sigue desde el paso que falló con la misma spec.
- **Continuar con una instrucción** hace lo mismo, con tus palabras para el agente.
- **Continuar a revisión** manda el trabajo a revisión ya.
- **Empezar de nuevo** la ejecuta otra vez desde el principio.
- Si el proveedor alcanzó su límite de uso, puedes continuar con otro proveedor.

Mientras una ejecución está en marcha, **Decirle al agente** le envía una nota. La lee en su siguiente turno, sin detener la ejecución. También puedes pausarla y reanudarla. Debajo están el coste, la duración, el modelo y los pasos, con un **Resumen** y el **Log** completo.

### Lo que te necesita y las entregas

- **Requiere tu atención** agrupa por proyecto todo lo que te espera. Desde una fila puedes responder una pregunta, revisar cambios, crear una pull request en borrador, aprobar o rechazar. Puedes posponer una fila o marcarla como hecha; Desktop ve lo mismo. **Ver opciones** lista todo lo que Desktop ofrece para esa fila.
- **La revisión de una entrega** muestra qué cambió, cómo se comprobó, qué mirar, la vista previa de la fusión, la CI y el diff de cada archivo cambiado. Después creas la pull request, integras, pides cambios con una nota, arreglas la CI o la descartas.

### Opciones del proyecto

El menú **…** de un proyecto abre **Entregas**, **Ejecuciones** (su historial), sus ajustes, **Código** (los archivos del proyecto) y **Papelera**. **Papelera** guarda las misiones y specs eliminadas; **Restaurar** recupera una. Borrar definitivamente se hace en Desktop. Desde el mismo menú puedes pausar o reanudar la cola del proyecto.

**Analíticas** muestra el gasto en IA y su tendencia, las ejecuciones, los tokens, la media por ejecución y la tasa de fallos, para 7, 30 o 90 días y por proveedor.

### Tabletas

En una pantalla ancha, las misiones muestran la lista junto a la conversación, y dos misiones lado a lado. Las entregas muestran los archivos junto al diff abierto. Con teclado, **⌘↵** envía, **Esc** vuelve atrás y **⌘1–3** cambia de sección.

### Claro u oscuro

**Ajustes ▸ Apariencia ▸ Tema**, en la app, tiene **Sistema**, **Claro** y **Oscuro**.

## Permisos

El móvil sigue las mismas reglas que el [servidor MCP](5-mcp-server.md) de Desktop. **Ajustes ▸ MCP** en Desktop decide lo que puede hacer: hacer cambios, gastar dinero en ejecuciones de IA o dar pasos que no se pueden deshacer. Si una acción está desactivada, el móvil lo dice.

Un paso que gasta dinero muestra antes su coste. Un paso que no se puede deshacer muestra exactamente lo que hará y espera tu **Sí**.

En **Ajustes ▸ Móvil** de Desktop puedes limitar un dispositivo emparejado a algunos proyectos. Ese dispositivo conserva las specs, los rails, las ejecuciones, lo que te necesita y las entregas de esos proyectos. Las misiones necesitan acceso a todos los proyectos.

## Fuera de tu Wi-Fi

El móvil habla directamente con tu ordenador, por una conexión cifrada. Tus misiones, specs y código nunca pasan por un servidor nuestro.

Solo la reconexión usa uno: cuando la app se abre de nuevo, el móvil y Desktop se encuentran a través de un pequeño buzón en specrails.dev. Contiene los datos de la conexión (direcciones de red e identificadores de dispositivo), que caducan a los 60 segundos, y nada sobre tus proyectos.

En la misma Wi-Fi funciona sin más. Fuera de casa, pon los dos dispositivos en la misma red privada, por ejemplo con **Tailscale**: instálalo en el ordenador y en el móvil e inicia sesión con la misma cuenta.

## Si algo falla

- **No se empareja o no se reconecta.** Comprueba que los dos dispositivos están en la misma Wi-Fi o en la misma red privada, y que la red no aísla los dispositivos entre sí. Asegúrate de que Desktop está abierto y de que **Ajustes ▸ Móvil** muestra el acceso activado. Después vuelve a abrir la pantalla de emparejamiento para obtener un QR nuevo.
- **Muestra Actualiza Specrails Desktop.** Actualiza Desktop en tu ordenador y vuelve a comprobarlo.
- **Una acción dice que está desactivada.** Actívala en **Ajustes ▸ MCP** de Desktop.
- **Falta un proyecto.** Puede que el dispositivo esté limitado a algunos proyectos en **Ajustes ▸ Móvil** de Desktop.

## Bueno saberlo

- **Solo avisos locales.** Con la app abierta, el móvil te avisa cuando un rail o un loop termina y cuando algo te necesita. Con la app cerrada no recibe nada.
- **Mantén Desktop en marcha.** La app habla con un Desktop en marcha. Si tu ordenador entra en reposo o Desktop se cierra, las actualizaciones en directo se pausan hasta que vuelva. [Mantener el ordenador despierto](../insights/4-background-processes.md) lo evita.
- **En el móvil no se ejecuta nada.** Los repositorios, las sesiones de los proveedores y las ejecuciones se quedan en tu ordenador.
