# Añade un proyecto y sus repositorios

Un proyecto es un producto con un único conjunto compartido de Specs. Puede tener un repositorio, varios, o carpetas extra que sirven solo de contexto.

## Elige cómo empezar

Pulsa **Añadir proyecto** en la barra lateral. Specrails te pregunta cómo quieres empezar:

| Opción | Úsala cuando |
| --- | --- |
| **Proyecto existente** | El código ya está en tu ordenador o en GitHub |
| **Proyecto nuevo** | Solo tienes una idea |
| **Hablarlo en una misión** | No tienes claro qué repositorios necesitas. Cuéntale tu objetivo al agente: encuentra los repositorios que encajan, o crea uno, y configura el proyecto contigo |

Un proyecto que ya está en un perfil en la nube no se vuelve a añadir: [ábrelo desde su perfil](../cloud/2-several-computers.md#open-projects), y sus Specs y sus misiones vienen con él.

## Añade un proyecto existente

1. En **Ruta del proyecto**, elige la carpeta con tu código. Para traerlo de GitHub, pulsa **Clonar desde GitHub** e indica el repositorio y una carpeta nueva para él. La clonación usa las credenciales de Git de tu ordenador.
2. Ponle un **Nombre para mostrar** si quieres. Si no, Specrails usa el nombre de la carpeta.
3. Si el producto tiene más de una carpeta, abre **Configuración multirrepositorio** y añade las demás.
4. Pulsa **Añadir proyecto**.

Specrails comprueba primero las herramientas necesarias. Si falta algo esencial, el botón queda desactivado y **Más información** te explica cómo instalarlo.

El proyecto aparece enseguida en la barra lateral, y las misiones funcionan desde el primer momento. Si falla la preparación del proyecto, su fila dice **Fallo al preparar el workspace — clic para reintentar**.

Añadir un proyecto no cambia tu repositorio. Specrails guarda sus propios archivos fuera de él; consulta [dónde viven tus datos](../settings/4-where-your-data-lives.md).

## Empieza un proyecto nuevo

Pulsa **Proyecto nuevo**, ponle un **Nombre**, elige **Dónde crearlo** y, si quieres, escribe **¿Qué quieres construir?**. **Crear proyecto** crea un repositorio Git vacío, lo añade como proyecto y abre en él una misión con tu idea como primer mensaje. Desde ahí defines con el agente qué construir. Si el agente plantea varios pasos, el plan puede convertirse en una [cadena](../building/4-chains.md) de Specs.

## Cámbialo más tarde

Abre **Ajustes del proyecto ▸ General ▸ Workspaces y carpetas de contexto del proyecto** para añadir, editar o desvincular carpetas y elegir la rama de integración de cada repositorio. Una carpeta sin Git es **Solo contexto**: los agentes pueden leerla, pero ninguna Spec puede cambiarla.

## Varios proyectos sobre un mismo repositorio

Puedes añadir un repositorio que ya usa otro proyecto. Los proyectos son independientes: cada uno tiene sus propias Specs, misiones y ajustes. Solo se comparte el código. Quitar un proyecto deja intactos los demás.

Siguiente: [orientarte en la app](5-the-dashboard-tour.md) y [tu primera misión](../missions/1-first-mission.md).
