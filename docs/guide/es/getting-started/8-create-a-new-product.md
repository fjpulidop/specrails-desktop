# Crea un producto nuevo

Cuando tienes una idea pero aún no hay código, el Constructor de proyectos la convierte en un plan, un repositorio nuevo y un primer conjunto de specs listas para construir.

## Describe la idea

1. Pulsa **Añadir proyecto** en la barra lateral y luego **Proyecto nuevo**.
2. Elige la IA y escribe una o dos frases sobre tu app. Si prefieres no decidir, pulsa **Sorpréndeme**: el Constructor lo propone todo y tú lo apruebas o lo cambias.
3. Responde a las preguntas breves del Constructor.

En esta fase el Constructor solo conversa y planifica. Funciona con IAs que pueden ejecutarse en modo de solo lectura, así que puede que algunas no estén disponibles.

Puedes salir cuando quieras. Tu plan se guarda: la próxima vez que abras el Constructor, retómalo en **Continúa donde lo dejaste**.

## Aprueba el blueprint

El panel **Blueprint** se va rellenando mientras conversas: el producto, su flujo principal, la plataforma, el stack, los hitos y las suposiciones. En Misión ocupa el lugar del panel lateral; si no lo ves, muestra la barra lateral derecha con el botón de la barra de título o con **Option+Cmd+B** (**Ctrl+Alt+B**).

Cuando todo está decidido, pulsa **Aprobar y generar specs**, o escribe lo que quieras cambiar. El Constructor escribe de 5 a 10 specs para el primer hito y comprueba su calidad. Haz clic en una spec del panel para leerla entera.

**¿Listo para crear las specs?** muestra lo que falta. Si la comprobación encuentra problemas, pulsa **Pedir al Constructor que lo corrija**.

## Crea el proyecto

Pulsa **Crear specs**. Hasta que confirmes el siguiente formulario, no se escribe nada en el disco:

- **Nombre del proyecto** y **Ubicación**: una carpeta nueva, o una vacía.
- **Proveedores de IA**: los que el proyecto puede usar.
- **Crear repositorio privado en GitHub**: opcional. Aparece cuando el CLI de GitHub está instalado, y necesitas haber iniciado sesión en él.

**Crear proyecto** crea la carpeta y su repositorio Git, añade el proyecto a Specrails y pone las specs en su backlog con la etiqueta **M1**.

## Lanza el primer hito

Pulsa **Lanzar el Hito 1**, o **Abrir el proyecto** para mirar primero. Para lanzarlo más tarde, abre **Blueprint** en la barra lateral derecha del proyecto, donde también puedes elegir la IA que lo ejecuta.

Las specs se ejecutan una a una, cada una en su propio rail, en el orden en que dependen unas de otras. **Cuando una spec está completamente construida, Specrails la fusiona por sí solo en tu rama de integración local**, así la siguiente se construye sobre ella. **Continuar automáticamente** decide qué pasa entonces:

- **Activado**: la siguiente spec empieza sola.
- **Desactivado**: Specrails se detiene tras cada una y espera a **Lanzar siguiente rail**.

Un hito se pausa si una spec falla o no se puede fusionar. Entonces aparece en [Pendientes](7-search-inbox-and-live-board.md#inbox) con **Reanudar**. **Cancelar cadena** deja de lanzar más specs; lo que ya está en marcha continúa.

Para revisar cada cambio antes de fusionarlo, lanza tú mismo las specs desde el Tablero. Consulta [rails y trabajos](../pipeline/1-rails-and-jobs.md).

## Planifica los siguientes hitos

**Blueprint** muestra el progreso de cada hito. Para el siguiente hito planificado, pulsa **Generar M2**. El Constructor lee el código que tienes ahora y propone sus specs. Ajústalas conversando y añádelas al backlog con el botón **Confirmar … specs como M2**.

Esto solo funciona con proyectos creados con el Constructor. Para código que ya tienes, [añade un proyecto existente](4-adding-your-first-project.md).
