# Avisa a otras herramientas con webhooks

Un webhook envía un mensaje a otra herramienta, como el chat de tu equipo o tu CI, cuando una Spec cambia de estado. Configúralos en **Ajustes ▸ Webhooks**.

## Añade uno

1. Introduce la **URL del webhook**.
2. Elige los eventos: **Spec iniciado** (se está construyendo, en vivo o sola), **Spec entregado**, **Spec detenido**, **Spec cerrado** y **Spec descartado**.
3. Si quieres, añade un secreto de firma. Así cada petición va firmada en la cabecera `X-Specrails-Signature`, y el receptor puede comprobar que viene de tu Specrails.
4. Elige **Añadir webhook** y después **Enviar ping de prueba** para probarlo.

**Desactivar** pausa un webhook sin eliminarlo.

## Qué contiene

Cada mensaje nombra el evento y la Spec: su número y su título, el estado que dejó y el que alcanzó, si se construye en vivo o sola, la regla que la detuvo y su pull request una vez entregada. Nunca contiene el texto de la Spec, tu código ni tus conversaciones. Las peticiones salen de tu ordenador, así que la dirección tiene que ser accesible desde él.
