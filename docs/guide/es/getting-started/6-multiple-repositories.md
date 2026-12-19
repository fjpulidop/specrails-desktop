# Un proyecto, varios repositorios

Usa una sola Spec cuando un cambio cruza los límites entre repositorios, como un endpoint de API y el cliente que lo consume.

## Define los límites

Añade los repositorios al mismo proyecto en **Ajustes del proyecto ▸ General ▸ Workspaces y carpetas de contexto del proyecto**, ponles nombre y elige la rama de integración de cada uno, por ejemplo `staging`. Las ramas de una Spec parten de ella, y sus pull requests van a ella.

## Di dónde va el cambio

En un proyecto con varios repositorios, un Intent dice cuáles cambia, y el agente puede añadir otro cuando lo necesita. Revísalos antes de guardar la Spec. La misma ruta en dos repositorios no es el mismo archivo.

## Construye y entrega

Cuando se construye la Spec, cada repositorio recibe su propio checkout, todos con el mismo nombre de rama. La verificación pasa las comprobaciones propias de cada repositorio. La entrega abre una pull request por repositorio. Consulta [checkouts y puertos](../building/5-checkouts-and-ports.md).

Git no puede convertir repositorios separados en un único cambio atómico. Fusiona las pull requests en el orden en que dependen unas de otras, y no des por hecho que un repositorio en verde significa que todo el cambio está dentro.

Desvincular un repositorio del proyecto nunca borra sus archivos locales.
