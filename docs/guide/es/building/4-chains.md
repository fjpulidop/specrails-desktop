# Cadenas

Una cadena son varias Specs guardadas, en orden, lanzadas a la vez. Se construyen una detrás de otra en una rama y terminan en una sola pull request, con una sección para cada Spec.

## Crea una cadena

- **Desde un plan.** En una misión, el agente puede presentar varios Intents en orden. En cuanto están todos guardados, el plan está listo para lanzarse como cadena.
- **A mano.** En una Spec guardada, elige **Añadir a una cadena…** y luego una **Cadena** o una **Cadena nueva** con su nombre.

Las cadenas aparecen encima de los [rails](1-live-or-alone.md#rails-list), cada una como una tarjeta: sus Specs en orden, cuántas están terminadas y cómo va (**Lista para lanzar**, **Trabajando**, **Esperando sus comprobaciones**, **Una Spec se ha parado**, **En pausa** o **Terminada**). Cada Spec muestra su lugar, como **2/3**, y la que espera dice **Espera a #12**.

En la tarjeta puedes **Renombrar** la cadena, **Subir** o **Bajar** una Spec, **Sacar de la cadena** una Spec, o **Deshacer** la cadena: sus Specs se quedan como están, cada una por su cuenta.

## Lánzala

**Lanzar…** abre una sola hoja con las reglas de cada Spec que todavía no ha empezado. No hay límite para toda la cadena: cada Spec tiene el suyo. Después:

- Cada Spec la construye sola un agente nuevo que recibe solo esa Spec, en su propia conversación.
- La siguiente empieza cuando la anterior está entregada y pasan sus comprobaciones (o no tiene ninguna). No espera a que la fusiones.
- Todas comparten el mismo checkout y la misma rama, así que no se reinstala nada entre una y otra. Lo que una Spec dejó sin confirmar se aparta en una rama propia antes de que empiece la siguiente.
- Cada Spec pasa su propia puerta: sus pruebas, una verificación de todo y una revisión de lo que cambió.

## Cuando algo se interpone

- **Una Spec se para**: las de detrás esperan; una cadena nunca se salta ninguna. Retómala o relánzala; en cuanto se entrega, la cadena sigue sola. Si la descartas, su trabajo se aparta en una rama propia y la cadena sigue desde donde estaba.
- **Pausar** impide que empiecen Specs nuevas. La que ya está trabajando sigue. **Lanzar de nuevo** reanuda la cadena.
- Escribir en la conversación de la Spec que se está construyendo la pasa a en vivo, como siempre; la cadena la espera.

Las Specs de la cadena se cierran solas cuando se fusiona su pull request.
