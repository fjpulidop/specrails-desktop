# Usa el terminal del proyecto {#integrated-terminal}

El terminal integrado te da un shell propio junto a tus misiones y tu tablero.

## Ábrelo

Fuera de una misión, pulsa **Cmd+J** (**Ctrl+J** en Windows y Linux) o usa el botón del extremo derecho de la barra de estado. Puedes tener hasta diez sesiones por proyecto, cada una en su pestaña, que puedes renombrar. Estas sesiones empiezan en la carpeta del proyecto con el perfil de tu shell, y siguen funcionando cuando ocultas el panel, cambias de pestaña o cambias de proyecto; solo cerrar una sesión la termina. El estado del panel se recuerda por proyecto, y **Cmd+F** busca en el historial.

Dentro de una misión el terminal es una pestaña de la misión, no un panel inferior, y la barra de estado no tiene su botón. Usa el botón del terminal en la barra de título de la misión, o **Cmd+J** (**Ctrl+J**) para alternar entre el terminal y la conversación. **+** abre otro, con doble clic en una pestaña la renombras y al cerrarla termina su sesión. Mientras la misión construye una Spec, los terminales nuevos empiezan en la copia de esa Spec; si no, en la carpeta del proyecto. Las pestañas de la misión no se recuperan al cerrar la app. El botón **▶** de un comando en una respuesta lo ejecuta ahí mismo y muestra su salida en un recuadro debajo, donde puedes detenerlo o abrirlo en una pestaña de terminal.

Los comandos de una misión se ejecutan en un mismo terminal, el que abre **Cmd+J**: la variable o la carpeta que deja uno está ahí para el siguiente, y para lo que escribas tú. Mientras uno sigue en marcha, como un servidor, el siguiente se ejecuta en otro terminal, que empieza en la misma carpeta y con las mismas variables de entorno. Al detener un comando se le pide que termine, como con **Ctrl+C**; púlsalo otra vez para terminarlo a la fuerza. En los dos casos el terminal sigue. Si lo cierras, el siguiente comando empieza en uno limpio.

## Confirma el directorio

Comprueba el proyecto, el repositorio y el directorio actual seleccionados antes de ejecutar un comando. En un proyecto con varios repositorios, rutas relativas parecidas pueden referirse a código distinto. Un terminal abierto fuera de una misión no sigue la copia de una Spec: para ver lo que está construyendo un agente, haz `cd` a esa copia.

Usa los comandos de desarrollo y verificación documentados del proyecto. Mantén visibles los servicios de larga duración y detén el proceso que iniciaste cuando ya no lo necesites.

## Observa los servicios de los agentes

Para un servidor que inició un agente, abre [Procesos](4-background-processes.md). Esa vista conserva logs acotados y la identidad del proceso incluso después de que desaparezca el indicador en vivo.

La salida del terminal y los logs de los procesos pueden contener datos de la aplicación o secretos. Revísalos antes de copiarlos o adjuntarlos a otro servicio.
