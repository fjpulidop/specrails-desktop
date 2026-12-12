# Dale a las ejecuciones el entorno que necesitan {#project-environment}

Algunos proyectos necesitan credenciales o archivos locales para compilar y probar, por ejemplo un token para un registro de paquetes privado. Las ejecuciones trabajan en copias separadas de tu código, así que dile a Specrails qué debe pasarles. Nunca subas secretos con commit para esto.

Todo lo de esta página está en **Ajustes del proyecto**.

## Nombra las variables

En **Entorno ▸ Entorno de worktrees**, añade los **nombres** de las variables que necesitan tus ejecuciones y pulsa **Guardar entorno**. Specrails guarda solo los nombres. Cuando empieza una ejecución, lee cada valor de tu ordenador. Una app abierta desde el Dock o el Finder no ve las variables de tu shell, así que Specrails también mira en tu login shell. Guarda el valor real en el perfil de tu shell.

| Estado | Qué hacer |
| --- | --- |
| **Heredada** | Nada: la app se inició con ella |
| **Del login shell** | Nada: Specrails la leyó de tu login shell |
| **No definida** | Añade un `export` para ella al perfil de tu shell |
| **Shell agotó el tiempo**, **Fallo al leer el shell** | Acelera o arregla el perfil, o inicia Specrails desde un terminal |

Tras arreglar tu perfil, pulsa **Comprobar de nuevo**. Una ejecución con un nombre que falta empieza igualmente, y su log dice cuál. Los valores nunca se muestran. En Windows, Specrails usa solo el entorno con el que se inició.

## Copia archivos .env en las ejecuciones

En **Entorno ▸ Archivos de entorno en las ejecuciones**, **Copiar los archivos .env de este proyecto en las ejecuciones** copia los archivos `.env` ignorados de cada repositorio en todas las ejecuciones. Los agentes de esas ejecuciones pueden leerlos; nunca se suben con commit ni se muestran en las revisiones. Está desactivado por defecto.

## Elige qué pueden ver los agentes

**Entorno ▸ Entorno de los agentes** decide qué variables reciben los agentes del proyecto:

- **Heredar (predeterminado)**: todo con lo que se inició Specrails, más los nombres que añadiste.
- **Mínimo**: solo lo básico, el inicio de sesión del proveedor y los nombres que añadiste. Por ejemplo, se retienen las credenciales de la nube o de bases de datos.

Un cambio se aplica a los agentes que se inicien después. Si una herramienta deja de funcionar en Mínimo, añade el nombre de su variable.

## Turna el trabajo pesado {#work-slots}

Cuando varios agentes compilan o lanzan baterías de pruebas completas a la vez, la máquina se ralentiza para todos. **Entorno ▸ Plazas de ejecución** hace que ese trabajo se turne. Está desactivado hasta que añades una clase; **Añadir el preajuste heavy** añade una plaza compartida por todos los proyectos de esta máquina.

En cada clase, indica los **comandos** que siempre la usan (por nombre del ejecutable) y, si quieres, **líneas de comando** (`*` equivale a cualquier texto). Los agentes, raíles y bucles del proyecto los lanzan con `sr-slot run <clase> -- <comando>`: espera mientras todas las plazas estén ocupadas y muestra su puesto en la cola. El panel **Recursos de la app** muestra quién ocupa cada plaza y quién espera, y puede liberar una plaza atascada. Las plazas necesitan un Core que las admita; mientras tanto no cambia nada.

## Propiedades de Gradle para Android

Si pruebas una app de Android en un dispositivo, **Entorno ▸ Propiedades de Gradle para Test in Mobile Device** pasa un archivo de propiedades a la compilación:

- **Automático (por defecto)** usa `properties/<flavor>.properties` cuando el proyecto lo tiene.
- **Un archivo** usa siempre el archivo que elijas.
- **Ninguno** no pasa nada.

## Elige la rama

**Rama base ▸ Rama de integración** es de donde parten los rails y a donde van sus pull requests. Déjala vacía para usar la rama por defecto del repositorio. Con varios repositorios, fija la de cada uno en **General ▸ Workspaces y carpetas de contexto del proyecto**.

## Fija las comprobaciones

**Comandos de verificación** lista los comandos que deben pasar cuando el agente termina, como tus tests; lo que falla vuelve al agente. **Detectar comprobaciones del proyecto** los rellena. Con la lista vacía, el arquitecto propone comprobaciones en cada ejecución. Consulta también las [reglas del proyecto](7-existing-projects.md).

## Guía al agente

- **Instrucciones del agente**: cómo debe pensar y trabajar el agente en este proyecto. Sustituyen a las globales, que se escriben en **Ajustes ▸ Proveedores de IA ▸ Agente de misiones**.
- **General ▸ Pre-prompt de rail**: instrucciones extra solo para las ejecuciones de Implement.
- **Sub-agentes**: si las misiones pueden iniciar ayudantes que trabajan en paralelo. Cada uno gasta sus propios tokens.
- **Presupuesto ▸ Límite de revisión**: cuántas entregas pueden esperar tu revisión antes de que se rechacen ejecuciones nuevas.
