# Mantén Jira unido al proyecto

La integración con Jira enlaza las specs de un proyecto con las incidencias de un proyecto de Jira y mantiene sus estados sincronizados mientras avanza el trabajo. Un proyecto con varios repositorios sigue teniendo una sola conexión con Jira.

## Configura la correspondencia

Abre **Plugins**, pulsa **Instalar** en la tarjeta de Jira (**Gestionar** si otro proyecto ya lo usa) y elige el proyecto. El asistente tiene cuatro pasos: conectar tu cuenta (la URL de Jira más un correo de cuenta y un token de API para Jira Cloud, o un token de acceso personal para Jira Data Center), elegir el proyecto de Jira, asignar estados (opcional; si no, se emparejan por categoría) y **Conectar**. El token se guarda cifrado en tu ordenador.

Revisa las specs importadas antes de lanzar trabajo. No copies un ticket de Jira solo para cambiar otro repositorio: una spec puede apuntar a varios. Un proyecto se sincroniza con un proyecto de Jira; proyectos distintos pueden usar otros diferentes.

## Sigue la sincronización

Lanzar un rail mueve la incidencia enlazada a en curso. Una ejecución correcta la mueve a tu estado de revisión, y solo llega a hecho cuando se fusiona la pull request de la entrega o aceptas el resultado local; una ejecución fallida vuelve a por hacer con un comentario que incluye el resultado, el id de la ejecución, el coste y la duración. Specrails consulta Jira periódicamente para detectar los cambios hechos en el tablero, así que aparecen dentro del intervalo de consulta y no al instante. Una spec creada en un [Intent](../missions/6-intent-mode.md) llega a Jira solo cuando su entrega llega a revisión.

Las specs que vienen de Jira muestran su clave en la tarjeta, con **Abrir en Jira**. Para gestionar la conexión, abre **Plugins**, pulsa **Gestionar** en la tarjeta de Jira y elige el proyecto. Ahí encuentras **Sincronizar ahora**, el interruptor **Sincronización activada**, la lista **Actualizaciones pendientes de Jira** con **Reintentar**, y **Desconectar**. Desconectar detiene la sincronización y conserva las specs en tu tablero.

Descartar una spec normalmente la borra. Para mover su ticket de Jira a un estado en su lugar, elige uno en el ajuste de Jira para descartar.

## Cuando falla una actualización

Una ejecución terminada no prueba que Jira aceptara el cambio. Specrails reintenta cada actualización, y una que sigue fallando aparece en Pendientes en lugar de perderse. Comprueba que Jira permite ese cambio de estado y pulsa **Reintentar**. Si dice **Jira desconectado**, tu token caducó: pulsa **Reconectar**.
