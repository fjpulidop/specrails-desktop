# Tu móvil a través de la nube {#cloud-phone}

Con tus proyectos en un [perfil en la nube](1-profiles.md), Specrails Companion los lee aunque todos los ordenadores estén apagados, y te avisa cuando un agente te necesita, aunque la app esté cerrada. Entras con tu cuenta: no hay nada que emparejar ni hace falta estar en la misma Wi-Fi.

## Entra {#sign-in}

1. En el móvil, abre [companion.specrails.dev](https://companion.specrails.dev).
2. **En un iPhone o iPad, añádela primero a la pantalla de inicio**: toca Compartir, elige **Añadir a pantalla de inicio** y sigue desde el icono nuevo. Una pestaña del navegador olvida lo que guarda si pasas una semana sin abrirla, y no recibe avisos.
3. Elige **Entrar con GitHub**, con la cuenta que usan tus ordenadores. El móvil enseña unas letras para cada uno de tus ordenadores.
4. En un ordenador, abre **Ajustes ▸ Perfiles**. En **Un móvil quiere entrar**, elige **Dejarle entrar…**. También te enseña unas letras.
5. Si son las mismas, elige **Son las mismas** en el móvil y después **Son las mismas: dejarle entrar** en el ordenador. Si no lo son, no sigas: alguien podría estar en medio.
6. Deja Specrails abierto en ese ordenador hasta que tus proyectos aparezcan en el móvil.

Desde entonces, el móvil puede leer todos los proyectos y todas las misiones de todos tus perfiles.

## Qué puedes hacer desde él

Lees tus proyectos con sus Specs, sus cadenas y sus misiones, lo que te espera en ellas y lo que se ha gastado, tal como lo dejaron tus ordenadores la última vez. Si te quedas sin conexión con la app abierta, sigues viendo la última copia, y de cuándo es. Si la abres sin conexión, no enseña nada hasta que la hay.

El móvil también puede pedirle cosas a un ordenador, si lo permites en ese ordenador. Activa **Dejar que le pida cosas a este ordenador** al dejar entrar al móvil o, más tarde, activa su interruptor en **Órdenes de tus ordenadores y móviles**. Puede pedir [lo mismo que otro ordenador](3-ask-another-computer.md#what-you-can-ask), y si ese ordenador está apagado, lo que pides lo espera hasta una hora. Un lanzamiento se detiene si ese ordenador aún no ha aceptado los comandos del proyecto: acéptalos allí. **Lo que has pedido**, en los ajustes de la app, dice cómo ha ido cada cosa.

Mientras esté encendido un ordenador que acepte órdenes de este móvil, también puedes escribir o editar una Spec, empezar una misión y elegir [en qué ordenador](2-several-computers.md#continue-here) sigue. Dejar entrar o quitar un ordenador y borrar la cuenta se hace en un ordenador. También puedes [emparejar el móvil con uno](../integrations/4-mobile-companion.md) y trabajar con él directamente.

Mientras la app está abierta y uno de esos ordenadores está encendido, los dos se encuentran a través de la nube y luego hablan directamente, por una conexión cifrada. Lo que pides se responde al momento, ves al agente mientras escribe y la app dice **En directo**. Si vuestras redes no lo permiten, o la conexión se corta, todo sigue por la nube, un poco más lento. Para encontrarse, cada uno pregunta a un servidor público de Cloudflare qué dirección de internet tiene: nada tuyo pasa por ese servidor.

## Activa los avisos {#notices}

En la app, ve a **Ajustes ▸ Nube ▸ Avisos** y elige **Activar los avisos**. El móvil te pide que los permitas.

| Aviso | Cuándo llega |
| --- | --- |
| **Un agente te espera** | Te pide que elijas, te pregunta algo antes de seguir con la siguiente Spec de un plan, quiere cambiar un criterio, tiene trabajo listo que espera tu visto bueno, o necesita algo que solo puedes hacer tú |
| **Tu agente te ha contestado** | El agente al que escribiste desde este móvil ha terminado su respuesta |
| **Una Spec se ha parado** | La ha parado una regla o un fallo. No llega cuando la paras tú |
| **Una Spec está lista**, **Una cadena está lista** | Se ha construido sola, está entregada y pasan sus comprobaciones, o no tiene ninguna. Una cadena avisa una sola vez, al final |
| **Una Spec ha terminado sin pasar sus comprobaciones** | Está entregada, pero se agotó su límite, o Specrails falló una y otra vez, y sus comprobaciones fallan |
| **Una Spec ha agotado su límite después de entregar** | Está entregada, pero se agotó su límite, o Specrails falló una y otra vez, antes de saberse si pasan sus comprobaciones. Si aún estaban en marcha, otro aviso te dice cómo acaban |
| **Se ha quitado un ordenador** | Has quitado uno de tus ordenadores. Abre la app: hasta entonces, ese ordenador aún podría enviar avisos a este móvil |

Toca un aviso para ir a su misión, su Spec o su cadena. Si el ordenador que la tiene acepta órdenes de este móvil, puedes decidir ahí; si no, solo leerla. Si hay más de tres a la vez, llegan como uno solo, que abre **Requiere tu atención**.

Lo que no te pide nada también está ahí. En **Novedades**, esa pantalla guarda durante un día las Specs y las cadenas que tus agentes han terminado solos, y lo que han contestado a lo que escribiste desde este móvil, aunque tengas los avisos desactivados.

Si la app estaba abierta en segundo plano, puede que un iPhone solo la traiga al frente, tal como la dejaste. Entonces es la propia app la que te dice lo que aún no has visto. En cuanto lo ha hecho, los avisos se quitan de la pantalla del móvil.

En la pantalla donde los activas:

- **Qué dicen.** Al principio llegan **Sin nombres**: no dicen de qué proyecto o Spec se trata, porque el móvil los enseña con la pantalla bloqueada. **Con nombres**, sí lo dicen.
- **Quién los envía.** Desactiva el interruptor de los ordenadores de los que no quieras recibirlos.
- **Enviarme una prueba** comprueba que llegan.

## Cuando no llega ningún aviso {#no-notices}

- **Los envían tus ordenadores.** Uno que está apagado, en reposo, con Specrails cerrado o que no llega a Specrails Cloud no envía nada.
- **No has comparado las letras con ese ordenador.** Al dejar entrar al móvil las comparas con uno. Para que otro envíe avisos, o acepte órdenes, elige **Comparar letras…** en **Ajustes ▸ Perfiles** de ese otro.
- **Están desactivados allí.** En ese ordenador, **Enviar avisos a este móvil** tiene que estar activado, en **Ajustes ▸ Perfiles**.
- **Algunos proyectos no envían ninguno**: los de **Local** y los que has desactivado en **Ajustes ▸ Notificaciones** en ese ordenador.
- **Es de antes.** No se avisa de lo que ya te esperaba al activarlos, de lo que pasó hace más de seis horas ni de lo que lleva más de un día esperando.
- **Tienes la app delante.** Es ella la que te dice lo nuevo. Justo después de guardar el móvil, un aviso puede tardar algo más de un minuto.
- **Has contestado antes.** Lo que se puede contestar en el ordenador espera un minuto antes de llegar al móvil.
- **Una pregunta que el agente hace con sus palabras**, sin opciones para elegir, solo avisa si le habías escrito desde este móvil.
- **Llevas tiempo sin abrir la app.** Pasadas unas seis semanas, dejan de llegar. La pantalla dice hasta qué día llegan.
- **Un iPhone antiguo.** Necesitan iOS 16.4 o posterior.

## Conviene saber

- **Para entrar hay una sola dirección**, companion.specrails.dev. La app de specrails.dev/companion-app es para emparejar.
- **Las dos formas funcionan a la vez.** También puedes emparejar este móvil con un ordenador. La app enseña una cada vez, primero la conexión directa. Para ver la copia de la nube, elige **Leer desde la nube** en **Ajustes ▸ Nube**.
- **Cuando cambian las claves de un perfil**, la app no enseña nada de él hasta que uno de tus ordenadores, con Specrails abierto, lo prepara otra vez.
- **Cerrar sesión**, en los ajustes de la app, borra del móvil todo lo de la nube. Tus proyectos se quedan donde estaban.
- **Si pierdes el móvil, [quítalo](5-keys-and-account.md#remove).** Quien lo tenga desbloqueado puede leer tus proyectos y pedir cosas a los ordenadores que aceptan sus órdenes.
