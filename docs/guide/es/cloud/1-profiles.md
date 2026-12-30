# Perfiles en la nube {#cloud-profiles}

Un perfil en la nube mantiene al día en todos tus ordenadores los proyectos que elijas, y te deja seguirlos desde el móvil. Es opcional: sin él, Specrails no necesita ninguna cuenta y tus proyectos se quedan en este ordenador.

## Elige qué proyectos ves

El menú de la izquierda de la barra de título los muestra por perfiles:

- **Local**: los proyectos que solo están en este ordenador.
- **Tus perfiles en la nube**, por su nombre. Cada uno reúne proyectos que van juntos, como los del trabajo, los de casa o los de un cliente.
- **Todos**: todos los proyectos a la vez.

Debajo de cada perfil pone cómo está: **Al día**, **Actualizando**, **Sin conexión** o **Necesita tu atención**.

## Qué va a la nube y qué no {#what-travels}

Specrails Cloud guarda una copia de lo que hay en tus perfiles. Se cifra en tu ordenador antes de salir, y solo pueden leerla los ordenadores y móviles que dejas entrar. El servidor no puede.

Lo que va, de cada proyecto que pones en un perfil:

- Su nombre y la dirección de sus repositorios, para que otro ordenador pueda abrirlo.
- Sus Specs y sus cadenas, con su historial y cómo va cada construcción.
- Sus misiones, con todo lo que se ha dicho en ellas, su tiempo y su gasto.
- Sus ajustes, sus reglas y sus instrucciones. Todo va tal como está escrito, también los comandos de verificación y los mensajes: no pongas secretos ahí.
- Lo que gasta en él cada ordenador, sumado por días.

También van tus preferencias de la app, como el tema, el idioma y los límites de gasto.

Lo que no va:

- **Tu código.** Vive en tu repositorio y pasa de un ordenador a otro con Git, como siempre. Lo que una misión cita de él va con sus mensajes.
- **Tus claves e inicios de sesión** de Claude, Codex y los demás proveedores, y los valores de las variables de entorno. De las variables solo van los nombres.
- **Los archivos adjuntos.** De los de una misión, los otros ordenadores ven los nombres; de los de una Spec, nada. El móvil puede pedir las imágenes de una misión: el ordenador que las tiene se las manda cifradas, y se borran de la nube al llegar o, como mucho, en una hora.
- **La salida de tus comprobaciones y pruebas.** Los otros ordenadores ven si han pasado.
- **Los proyectos de Local** y las misiones sin proyecto.

## Empieza

1. Abre **Ajustes ▸ Perfiles** y elige **Entrar con GitHub**. Se abre el navegador para terminar. GitHub solo le dice a Specrails quién eres: no le da acceso a tus repositorios.
2. Elige **Nuevo perfil…** y ponle un nombre.
3. En el perfil nuevo, elige **Mover aquí un proyecto…**. La ventana dice qué va y qué se queda. **Mover al perfil** lo pone ahí.
4. Crea tu código de recuperación, como explica el apartado siguiente.

Specrails Cloud todavía no está abierto a todos: de momento solo pueden entrar las cuentas de GitHub con invitación. Si la tuya no la tiene, Specrails te lo dice y sigue trabajando en este ordenador como antes.

## Guarda un código de recuperación {#recovery-code}

En **Ajustes ▸ Perfiles**, en **Código de recuperación**, elige **Crear un código**. Guárdalo donde guardas tus contraseñas y después elige **Lo he guardado**: a partir de ahí no se vuelve a enseñar.

El código abre tus perfiles en un ordenador nuevo si pierdes todos los demás. Sin él, y si no te queda ninguno de tus ordenadores, no los puede abrir ahí nadie, ni siquiera nosotros.

## Añade otro ordenador {#second-computer}

1. En el ordenador nuevo, abre **Ajustes ▸ Perfiles** y entra con la misma cuenta de GitHub. Te enseña unas letras.
2. En un ordenador que ya esté dentro, abre **Ajustes ▸ Perfiles**. En **Un ordenador quiere entrar** también hay unas letras.
3. Compáralas. Si son las mismas, elige **Son las mismas** en el ordenador nuevo y después **Son las mismas: dejarle entrar** en el otro. Si no lo son, no sigas: alguien podría estar en medio.

Si ya no tienes otro ordenador, elige **Usar el código de recuperación** en el nuevo y escribe tu código.

El ordenador nuevo ya tiene tus perfiles: puede leerlos todos, y cambiarlos. La página siguiente explica cómo [abrir en él sus proyectos](2-several-computers.md).

## Conviene saber

- **En la nube no se construye nada.** Tus agentes siguen trabajando en tus ordenadores, con tus propios proveedores. Un ordenador apagado, en reposo o con Specrails cerrado no construye nada.
- **Tus carpetas se quedan donde están.** Mover un proyecto a un perfil no mueve ningún archivo de tu código.
- **Un perfil es solo tuyo.** Une tus propios ordenadores y móviles. No comparte un proyecto con otras personas: eso se sigue haciendo con Git.
- **El espacio es limitado**: 20 perfiles, 20 ordenadores y 5 móviles, con 50 MB en cada perfil y 100 MB en total. Si las misiones de un proyecto no caben todas, las que llevan más tiempo sin mensajes nuevos se quedan en su ordenador, y Specrails te lo dice.
