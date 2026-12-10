# Usa el terminal del proyecto {#integrated-terminal}

El terminal integrado te da un shell propio junto a tus misiones y tu tablero.

## Ábrelo

Pulsa **Cmd+J** (**Ctrl+J** en Windows y Linux) o usa el botón del extremo derecho de la barra de estado. Puedes tener hasta diez sesiones por proyecto, cada una en su pestaña, que puedes renombrar. Empiezan en la carpeta del proyecto con el perfil de tu shell, y siguen funcionando cuando ocultas el panel, cambias de pestaña o cambias de proyecto; solo cerrar una sesión la termina. El estado del panel se recuerda por proyecto, y **Cmd+F** busca en el historial.

## Confirma el directorio

Comprueba el proyecto, el repositorio y el directorio actual seleccionados antes de ejecutar un comando. En un proyecto con varios repositorios, rutas relativas parecidas pueden referirse a código distinto. Una pestaña del terminal no sigue automáticamente un worktree de entrega ni otro repositorio seleccionado en otro sitio.

Usa los comandos de desarrollo y verificación documentados del proyecto. Mantén visibles los servicios de larga duración y detén el proceso que iniciaste cuando ya no lo necesites.

## Observa los servicios de los agentes

Para un servidor iniciado con las herramientas en segundo plano de la misión, abre [Procesos](4-background-processes.md). Esa vista conserva logs acotados y la identidad del proceso incluso después de que desaparezca el indicador en vivo.

La salida del terminal y los logs de los procesos pueden contener datos de la aplicación o secretos. Revísalos antes de copiarlos o adjuntarlos a otro servicio.
