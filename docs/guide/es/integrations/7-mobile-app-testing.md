# Prueba apps móviles

Con el plugin Tapflow, Specrails compila tu app de iOS o Android, la abre en un simulador dentro de una ventana, y te deja a ti o al agente probarla. No se publica ni se fusiona nada.

## Qué necesitas

**Un Mac con Apple Silicon.** Tapflow no funciona en Windows, Linux ni en Mac con Intel, ni para iOS ni para Android. En esos equipos, su tarjeta en Plugins dice **no disponible**.

| Para probar en | También necesitas |
| --- | --- |
| **Simulador de iOS** | Xcode 26 o 27 |
| **Emulador de Android** | El SDK de Android; la configuración puede instalarlo por ti |

Funciona con apps nativas de iOS y Android, Flutter, React Native y Expo. Las apps se ejecutan en simuladores y emuladores, no en un teléfono físico.

## Configúralo

1. Abre **Plugins** en la barra lateral izquierda y pulsa **Instalar** en la tarjeta de **Tapflow**.
2. Pulsa **Instalar**. La configuración se ejecuta en un terminal ahí mismo. Responde a sus preguntas: puede pedirte la contraseña de tu Mac, instalar el SDK de Android o abrir Ajustes del Sistema.
3. Cuando termine, activa Tapflow con su interruptor.

Actívalo solo mientras pruebas. **Configurar iOS y Android** vuelve a ejecutar la configuración.

## Ejecuta tu app

Hay tres formas:

- **Tras una entrega.** La misión muestra una tarjeta **Probar en dispositivo móvil**. Pulsa **Probar en el dispositivo**, o elige **iOS**, **Android** o **Ambas**. **Ahora no** la oculta.
- **En cualquier momento.** Abre **Loops**, busca **Probar en dispositivo móvil** y pulsa **Probar en dispositivo…**. Elige el proyecto, qué probar (**Código actual**, **Una entrega en revisión** o **Una rama**), la plataforma y, si quieres, el dispositivo. Pulsa **Probar en dispositivo**.
- **Pídeselo al agente.** En una misión, di «ejecuta la app en el iPhone». Mientras construyes en [Intent](../missions/6-intent-mode.md), ejecuta el código de ese Intent.

Cuando la app está lista, su dispositivo se abre en una ventana. Usa el ratón como si fuera tu dedo. **Abrir** en la tarjeta trae la ventana de vuelta. Aproximadamente un minuto después de cerrarla, el dispositivo se apaga para liberar memoria.

## Mira tus cambios en directo

Cuando una misión ha lanzado la app, la tarjeta muestra cómo llegan tus ediciones a ella:

| Tu app | Qué pasa |
| --- | --- |
| **React Native, Expo** | **Fast Refresh**: los archivos guardados se aplican solos |
| **Flutter** | **Hot reload**: los archivos guardados se aplican solos. **Reinicio en caliente** arranca de nuevo el código de la app |
| **iOS o Android nativo** | Pulsa **Recompilar** para compilarla y abrirla de nuevo en el mismo dispositivo |

## Mira dentro de la app

La tarjeta de una app en marcha también tiene:

- **Logs de la app**: lo que escribe la app mientras se ejecuta, y sus fallos.
- **Controles del dispositivo**: cambiar la ubicación, abrir un enlace, enviar un push, fijar permisos, cambiar entre claro y oscuro, y más. Algunos son solo de una plataforma, y la app lo dice.
- **Debug**: la CPU y la memoria de la app. En iOS, también sus peticiones de red.

## Ejecuta los tests

**Ejecutar tests** en la tarjeta ejecuta los tests que ya tiene tu proyecto, y sus linters. Si algo falla, ves qué test y dónde.

El agente también puede guardar **flows de la app**: scripts cortos que tocan la app y comprueban el resultado. Pídele uno, por ejemplo «guarda un flow que inicie sesión y abra el carrito». Cuando hay un flow, **Flows**, junto al cuadro de mensaje, ejecuta uno o **Ejecutar todos**.

## Si algo sale mal

- **Tapflow está apagado.** Enciéndelo en **Plugins ▸ Tapflow**.
- **La firma de Android no está configurada en este Mac.** La compilación necesita un archivo de firma que no está en tu Mac. Pulsa **Configurar la firma**, o **Firmar con una clave temporal** para probar la app de todos modos.
- **Una app del dispositivo estorba.** Ya hay instalada una app con otra firma. Pulsa el botón **Desinstalar**; se pierden los datos de esa app en el emulador.
- **El dispositivo está bloqueado.** Ábrelo, introduce su PIN y pulsa **Ejecutar de nuevo**.
- **La compilación falla.** **Abrir log** muestra cada paso.
