# La app complementaria móvil {#mobile-companion}

Specrails Companion es la app para móvil y tableta de tu Specrails Desktop. No es solo una ventana a tus rails. Desde ella revisas una entrega y la decides, respondes a lo que te necesita, sigues una misión mientras el agente escribe y lanzas el siguiente trabajo.

## Emparejar el móvil

El emparejamiento usa dos códigos QR, así que no tienes que teclear nada:

1. En Desktop, abre **Ajustes ▸ Móvil**, activa el acceso y elige **Emparejar companion web**. Aparece un código QR.
2. En la app Companion, elige **Conectar con Desktop** y escanéalo.
3. El móvil muestra un segundo código QR. Ponlo delante de la cámara del Mac y Desktop confirma el emparejamiento.

Puedes emparejar un mismo móvil con varios Desktop, por ejemplo el Mac del trabajo y el de casa. En la app, **Ajustes ▸ Desktops emparejados** los lista, y el título de Inicio cambia entre ellos.

## Qué puedes hacer desde el móvil

- **Hoy.** Arriba en Inicio ves lo que te necesita, lo que está en marcha, lo entregado hoy y el gasto de hoy. Ábrelo para ver los límites de uso de cada proveedor y tus límites de presupuesto; desde ahí puedes fijar uno.
- **Bandeja.** Desde una fila puedes:
  - responder a la pregunta de un agente;
  - reanudar una ejecución en pausa, también si superó su tope de coste;
  - reintentar una que falló;
  - crear una pull request en borrador;
  - aprobar o rechazar.

  También puedes posponer una fila o marcarla como hecha; Desktop y el MCP ven lo mismo. **Ver opciones** lista todo lo que Desktop ofrece para esa fila y el móvil puede hacer.
- **Entregas.** La revisión de una entrega muestra:
  - qué cambió y cómo se comprobó;
  - qué revisar;
  - la vista previa del merge y la CI;
  - el diff de cada archivo cambiado.

  Después puedes crear la pull request, integrar, pedir cambios con una nota, arreglar la CI o descartarla. Un paso que no se puede deshacer muestra exactamente lo que hará y espera tu **Sí**.
- **Misiones.** Tus misiones de todos los proyectos, con búsqueda y favoritas. En una misión puedes:
  - ver la respuesta mientras el agente escribe;
  - poner un mensaje en cola o reconducir el trabajo en curso;
  - adjuntar una foto, una captura o un archivo;
  - decidir sus tarjetas: crear la spec, asignarla, construirla en Intent o en un rail, o arreglar la CI de la PR;
  - continuar tras agotar el límite de uso;
  - pausar o traspasar su Intent.

  También puedes renombrar una misión, archivarla, moverla a la papelera (con Deshacer) o marcarla como favorita. Las favoritas son las mismas que muestra Desktop.
- **Tablero y rails.**
  - Specs: créalas (rápida, explorando o escrita), edita su título o descripción, adjunta una foto y muévelas.
  - Rails: lánzalos con la previsión de coste de Desktop y sigue su log en directo.
  - Una ejecución que falló explica por qué se detuvo.
- **Tabletas.** En pantalla ancha:
  - Misiones muestra la lista junto a la conversación, y dos misiones lado a lado.
  - Entregas muestra los archivos junto al diff abierto.
  - El tablero puede mostrar una columna por estado.

  Con teclado, **⌘↵** envía, **Esc** vuelve atrás y **⌘1–3** cambia de sección.

## Permisos

El móvil sigue los mismos interruptores que el MCP. **Ajustes ▸ MCP** decide lo que puede hacer: escribir, gastar dinero o dar pasos que no se pueden deshacer.

En **Ajustes ▸ Móvil** puedes limitar cada dispositivo emparejado a algunos proyectos. Las misiones y las decisiones necesitan todos los proyectos.

## Fuera de tu Wi-Fi

El móvil habla directamente con tu Mac; nada pasa por un servicio en la nube. En la misma Wi-Fi funciona sin más.

Fuera de casa, pon los dos dispositivos en la misma red privada con una VPN como **Tailscale**: instálala en el Mac y en el móvil e inicia sesión con la misma cuenta. Así Companion llega a tu Mac como si estuvieras en casa.

Si el emparejamiento o la reconexión no funcionan:

- Comprueba que los dos dispositivos están en la misma Wi-Fi o en la misma red de Tailscale, y que la red no aísla los dispositivos entre sí.
- Comprueba que Desktop está abierto y que **Ajustes ▸ Móvil** muestra el acceso activado.
- Vuelve a abrir la pantalla de emparejamiento para obtener un QR nuevo.

## Bueno saberlo

- **Avisos locales.** Con la app abierta, el móvil te avisa cuando un rail o un loop termina y cuando algo te necesita. Cerrada no recibe nada: nada sale de tu red.
- **Mantén el escritorio despierto.** Companion habla con un Desktop en marcha. Si tu Mac entra en reposo o la app se cierra, las actualizaciones en directo se pausan hasta que vuelva.
