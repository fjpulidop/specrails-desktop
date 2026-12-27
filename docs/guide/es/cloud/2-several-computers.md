# Trabaja desde varios ordenadores {#several-computers}

Los ordenadores que dejas entrar tienen los mismos proyectos en un perfil. Lo que haces en uno se ve en los demás en segundos, mientras tengan Specrails abierto, y lo que empezaste en uno puede seguir en otro.

## Abre los proyectos en este ordenador {#open-projects}

Elige el perfil en la barra de título. En la barra lateral, un proyecto que aún no está en este ordenador tiene **Abrir aquí…**. Di cómo:

- **Clonarlo**: Specrails clona su repositorio desde GitHub, con las credenciales de Git de este ordenador.
- **Usar una carpeta**: ya tienes una copia del mismo repositorio.
- **Usar un proyecto**: ya está en Specrails en este ordenador. Sus Specs y sus misiones se juntan con las de la nube.

**Abrir todo aquí…** abre el perfil entero. Usa lo que este ordenador ya tiene, clona el resto uno tras otro y te deja a ti lo que no puede hacer, como un repositorio que no está en GitHub. Sigue aunque cierres su ventana.

Después elige **Lo que falta en este ordenador**, en el menú del perfil, en **Ajustes ▸ Perfiles**. Lista los programas, los inicios de sesión, las variables de entorno y los repositorios que necesitan esos proyectos.

## Mira qué hacen los demás

- **Una Spec o una cadena** dice qué ordenador la está construyendo, y una Spec, además, en qué paso está.
- **Una misión** dice qué ordenador la tiene y cuánto tiempo lleva trabajando su agente. Puedes leerla aquí a medida que crece: lo que dice el agente llega más o menos una vez por minuto.
- **Lo que te espera allí** se ve en su Spec o en su misión. Lo contestas en ese ordenador, o desde este si aquel [acepta sus órdenes](3-ask-another-computer.md).

## Sigue aquí {#continue-here}

Solo un ordenador a la vez construye una Spec o escribe en una misión. Para seguir con ella en este, ábrela y elige **Seguir aquí**. El otro ordenador para en cuanto se entera.

Para elegir tú el ordenador, abre el menú con su nombre en el cuadro donde escribes. En una misión nueva dice dónde empieza; en una abierta, elegir otro ordenador la lleva allí. El otro tiene que estar encendido y [aceptar órdenes](3-ask-another-computer.md) de este. En el móvil, el mismo menú está a la izquierda del proyecto, y en una misión abierta aparece al tocar su título. Los archivos que adjuntas en este ordenador no van con una misión que empieza en otro.

- **Una Spec** que se estaba construyendo espera aquí, parada, hasta que la pongas en marcha. Parte de lo que ya se había entregado o, si no se entregó nada, de la rama del proyecto. El trabajo sin entregar se queda en el otro ordenador.
- **Una Spec de una cadena** viene con toda la cadena, que espera hasta que vuelvas a lanzarla.
- **Una misión** sigue a partir de sus mensajes. El agente de aquí sabe lo que se dijo, pero no lo demás que recordaba el otro, y los cambios que no se han subido al repositorio se quedan allí.
- **Una misión que está construyendo una Spec** viene con esa Spec. Specrails te lo dice antes de que digas que sí.

## Decide entre dos cambios {#conflicts}

Specrails junta lo que ha cambiado cada ordenador. Solo te pregunta cuando en dos de ellos se ha cambiado lo mismo: el menú dice **Necesita tu atención**, y **Ajustes ▸ Perfiles** enseña los dos cambios. Elige **Dejar este** o **Usar el otro**. Si uno de los dos es de solo lectura, copia lo que necesites y elige **Cerrarlo**.

Si dos ordenadores dieron el mismo número a dos Specs, una de ellas recibe otro y se te avisa.

## Sin conexión {#offline}

Si este ordenador no llega a la nube, tú sigues trabajando. Lo que cambias espera aquí y sube cuando vuelve la conexión, y una construcción que ya había empezado sigue adelante.

Sí necesitas conexión para empezar una construcción, para entregar, para fusionar y para seguir aquí lo que tiene otro ordenador.

## Lo que gastan {#spending}

Cuando otro ordenador ha gastado algo, **Analíticas** lo suma todo y dice, debajo del total, cuánto ha gastado cada uno. Arriba, elige **Todos los ordenadores** o **Este ordenador**. Los otros comparten lo que han gastado cada día, no cada llamada, así que **Specs principales** y **Todas las invocaciones** solo muestran lo que ha hecho este ordenador.

Los límites de gasto cuentan en cada ordenador por separado. Con un límite de 10 dólares al día, dos ordenadores pueden gastar 20 entre los dos. Una Spec que sigues en otro vuelve a tener allí su límite entero.

## Conviene saber

- **Un ordenador apagado conserva lo que estaba haciendo**, y sigue cuando vuelve. Si no va a volver, [quítalo](5-keys-and-account.md#remove): en [Pendientes](../getting-started/7-the-inbox.md), los demás dicen entonces **Ya no la construye nadie**, y puedes seguir tú.
- **Actualiza Specrails en todos.** En un ordenador con una versión más antigua, un perfil escrito por una más nueva es de solo lectura.
- **Los comandos esperan tu sí.** Una comprobación o una prueba escrita en otro ordenador no se ejecuta en este hasta que la aceptes, en **Ajustes del proyecto ▸ Comandos de verificación** o al lanzar la Spec.
- **Lo que eliminas se elimina en todos.** Una Spec o una misión que eliminas va a **Eliminados recientemente** en cada ordenador.
