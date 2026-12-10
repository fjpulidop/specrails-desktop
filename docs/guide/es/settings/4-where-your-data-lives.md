# Sabe qué copiar en una copia de seguridad

Tu código y los registros propios de Specrails viven en sitios distintos. Git protege tu código. No protege tus specs, así que haz copia de ambos.

## Dónde está todo

| Qué | Dónde | ¿En Git? |
| --- | --- | --- |
| Tu código | Las carpetas que añadiste | Sí |
| El registro escrito de lo que debe hacer cada cambio (OpenSpec) | `openspec/` en tu repositorio | Sí, cuando lo confirmas con commit |
| Tu backlog: cada spec, con su estado y etiquetas | `~/.specrails/projects` | No |
| Perfiles de agentes, agentes personalizados e historial de ejecuciones | `~/.specrails/projects` | No |
| Misiones y ajustes de la app | `~/.specrails` | No |

Specrails no cambia tu `.gitignore` ni deja archivos propios en tu repositorio.

> **Borrar `~/.specrails/projects` borra tus specs y perfiles.** Git no tiene copia de ellos.

## Haz una copia de seguridad

1. Cierra Specrails, para que no se esté escribiendo nada.
2. Copia toda la carpeta `~/.specrails` a un lugar seguro. **Ajustes ▸ Acerca de** muestra la ubicación exacta de la base de datos.

Para restaurar, cierra Specrails y vuelve a poner la carpeta. Conserva la copia original hasta que hayas comprobado tus proyectos. No borres la carpeta para arreglar un error de arranque: [informa del problema](9-server-recovery-and-problem-reports.md) en su lugar.

## Antes de quitar un proyecto

Quitar un proyecto de Specrails nunca borra tu código, pero **borra las specs, los perfiles y el historial del proyecto**. Volver a añadir la carpeta no los recupera. Haz antes una copia de seguridad si puedes necesitarlos.

## Recupera disco de los worktrees guardados {#retained-worktrees}

Cada ejecución de un rail trabaja en su propio worktree de Git, una copia separada de tu código. Cuando la ejecución se da por terminada, Specrails elimina esa copia si no se pierde nada. Si no, la conserva.

**Ajustes ▸ Almacenamiento ▸ Worktrees de ejecuciones guardados en disco** los lista de todos los proyectos, con su tamaño, cuánto tiempo llevan inactivos y por qué se conservaron:

1. Selecciona los marcados **Nada que perder**, o pulsa **Seleccionar todos los que no tienen nada que perder**.
2. Pulsa **Quitar**. Las ramas se conservan, salvo que también marques **Borrar también las ramas que no contienen nada nuevo**.

No puedes seleccionar un worktree con cambios sin confirmar, o con archivos que solo existen en él.

**Archivos guardados fuera de una PR**, en el mismo sitio, lista archivos que Specrails no pudo confirmar como propios tras una ejecución. Los aparta en lugar de borrarlos. Míralos y borra los que no necesites.

## Encuentra un ajuste

Pulsa **Cmd+K** (**Ctrl+K**) y escribe `/` para buscar entre todos los ajustes. Estos son los que ninguna otra página explica:

- **Ajustes ▸ Proveedores de IA ▸ Agente de misiones**: tus propias instrucciones para todas las misiones, si los agentes pueden usar repositorios públicos de GitHub y dónde los clonan.
- **Ajustes ▸ Proveedores de IA ▸ Continuar ejecuciones fallidas**: si Specrails reintenta una vez por sí solo tras un fallo que sabe arreglar.
- **Ajustes ▸ Proveedores de IA ▸ Instalaciones recordadas**: las herramientas que dejaste instalar a las ejecuciones en tu ordenador. Revoca una para que te lo vuelva a preguntar.
- **Ajustes ▸ Proveedores de IA ▸ Conectores en las misiones**: qué conectores de tus proveedores pueden usar las misiones.
- **Ajustes ▸ Código ▸ Editor**: el editor que usa **Abrir en el editor**.
- **Ajustes ▸ Webhooks**: envía un mensaje a una herramienta como Slack o Zapier cuando un trabajo termina o falla, o se supera un límite diario. Añade la dirección, elige los eventos y pruébalo con **Enviar ping de prueba**. Con un secreto de firma, quien lo recibe puede comprobar que un mensaje viene de ti.
