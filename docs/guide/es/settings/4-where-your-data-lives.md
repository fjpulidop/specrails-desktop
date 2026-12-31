# Qué guardar en tu copia de seguridad

Tu código y los registros propios de Specrails viven en sitios distintos. Git protege tu código. No protege tus Specs, así que haz copia de ambos.

## Dónde está todo

| Qué | Dónde | ¿En Git? |
| --- | --- | --- |
| Tu código | Las carpetas que añadiste | Sí |
| El trabajo de una Spec | Su rama, y su copia de trabajo mientras se construye | Sí, una vez entregado |
| Tus Specs: cada una con sus criterios, decisiones, pruebas y revisiones | `~/.specrails/projects/<project>/specs` | No |
| Misiones y ajustes de la app | `~/.specrails` | No |
| Una copia de los proyectos de un [perfil en la nube](../cloud/1-profiles.md) | Specrails Cloud, cifrada | No |

Specrails no cambia tu `.gitignore` ni deja archivos propios en tu repositorio.

> **Borrar `~/.specrails/projects` borra tus Specs.** Git no tiene copia de ellas.

## Haz una copia de seguridad

1. Cierra Specrails, para que no se esté escribiendo nada.
2. Copia toda la carpeta `~/.specrails` a un lugar seguro. **Ajustes ▸ Acerca de** muestra la ubicación exacta de la base de datos.

Si tienes [perfiles en la nube](../cloud/1-profiles.md), esa copia lleva también sus claves: guárdala donde nadie más pueda leerla.

Para restaurar, cierra Specrails y vuelve a poner la carpeta. Conserva la copia original hasta que hayas comprobado tus proyectos. No borres la carpeta para arreglar un error de arranque: [informa del problema](9-server-recovery-and-problem-reports.md) en su lugar.

Un [perfil en la nube](../cloud/1-profiles.md) no es una copia de seguridad: lo que eliminas en un ordenador se elimina en todos.

## Antes de quitar un proyecto

Quitar un proyecto de Specrails nunca borra tu código, pero **borra las Specs y el historial del proyecto**. Volver a añadir la carpeta no los recupera. Haz antes una copia de seguridad si puedes necesitarlos.

Si el proyecto está en un perfil en la nube, la nube conserva sus Specs y sus misiones: puedes [volver a abrirlo aquí](../cloud/2-several-computers.md#open-projects).

## Espacio en disco

Las copias de trabajo de una Spec se quitan del disco solas un día después de que se cierre o se descarte, sin perder nada. Consulta [copias de trabajo y puertos](../building/5-checkouts-and-ports.md).

## Encuentra un ajuste

Pulsa **Cmd+K** (**Ctrl+K**) y escribe `/` para buscar entre todos los ajustes. Estos son los que ninguna otra página explica:

- **Ajustes ▸ Proveedores de IA ▸ Agente de misiones**: tus propias instrucciones para todas las misiones, si los agentes pueden usar repositorios públicos de GitHub y dónde los clonan.
- **Ajustes ▸ Proveedores de IA ▸ Conectores en las misiones**: qué conectores de tus proveedores pueden usar las misiones.
- **Ajustes ▸ Webhooks**: avisa a otras herramientas cuando una Spec cambia de estado. Consulta [webhooks](../integrations/6-webhooks.md).
