# Mantén Jira unido al proyecto

La integración con Jira vincula las Specs de un proyecto con los tickets de Jira de un proyecto de Jira. Cada ticket de Jira sigue a su Spec mientras se construye. Un proyecto con varios repositorios sigue teniendo una sola conexión con Jira.

## Configura la correspondencia

Abre **Plugins**, pulsa **Instalar** en la tarjeta de Jira (**Gestionar** si otro proyecto ya lo usa) y elige el proyecto. El asistente tiene cuatro pasos: conectar tu cuenta (la URL de Jira más un correo de cuenta y un token de API para Jira Cloud, o un token de acceso personal para Jira Data Center), elegir el proyecto de Jira, asignar estados (opcional; si no, se emparejan por categoría) y **Conectar**. El token se guarda cifrado en tu ordenador.

Un proyecto se sincroniza con un proyecto de Jira; proyectos distintos pueden usar proyectos de Jira distintos. Los tickets de Jira aparecen en el Tablero con su clave y **Abrir en Jira**.

## El ticket de Jira sigue a la Spec

| La Spec | Su ticket de Jira |
| --- | --- |
| Un Intent se guarda como Spec | Se crea uno nuevo |
| Empieza a construirse, en vivo o sola | Pasa a en curso |
| Se entrega | Pasa a tu estado de revisión, con un comentario que enlaza la pull request |
| Se cierra | Pasa a hecho, con la pull request |
| Se descarta | Pasa al estado elegido para los descartes en los ajustes de la conexión, o vuelve al backlog |
| Se guarda de nuevo (restaurada, o retirada su entrega) | Vuelve al backlog |

Un Intent que todavía se está definiendo nunca se envía a Jira, y una Spec parada se queda en curso. Specrails también consulta Jira periódicamente para ver los cambios hechos en el tablero, así que aparecen dentro del intervalo de consulta y no al instante.

Para gestionar la conexión, abre **Plugins**, pulsa **Gestionar** en la tarjeta de Jira y elige el proyecto. Ahí encuentras **Sincronizar ahora**, el interruptor **Sincronización activada**, la lista **Actualizaciones pendientes de Jira** con **Reintentar**, y **Desconectar**. Desconectar detiene la sincronización y conserva las Specs en tu Tablero.

## Cuando falla una actualización

Specrails reintenta cada actualización, y una que sigue fallando aparece en [Pendientes](../getting-started/7-the-inbox.md) como **Falló la sincronización con Jira** en lugar de perderse. Comprueba que Jira permite ese cambio de estado y pulsa **Reintentar**. Si las actualizaciones se quedan en **Actualizaciones pendientes de Jira**, puede que tu token haya caducado: pulsa **Desconectar** y vuelve a conectar el proyecto con un token nuevo.
