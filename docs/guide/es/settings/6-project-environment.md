# Dale a los agentes el entorno que necesitan {#project-environment}

Algunos proyectos necesitan credenciales o archivos locales para compilar y probar, por ejemplo un token para un registro de paquetes privado. Una Spec se construye en una copia separada de tu código, así que dile a Specrails qué debe pasarle. Nunca subas secretos con commit para esto.

Todo lo de esta página está en **Ajustes del proyecto**.

## Nombra las variables

En **Entorno ▸ Variables de entorno en las copias de las Specs**, añade los **nombres** de las variables que necesitan los agentes y pulsa **Guardar entorno**. Specrails guarda solo los nombres. Cuando un agente empieza, lee cada valor de tu ordenador. Una app abierta desde el Dock o el Finder no ve las variables de tu shell, así que Specrails también mira en tu login shell. Guarda el valor real en el perfil de tu shell.

| Estado | Qué hacer |
| --- | --- |
| **Heredada** | Nada: la app se inició con ella |
| **Del login shell** | Nada: Specrails la leyó de tu login shell |
| **No definida** | Añade un `export` para ella al perfil de tu shell |
| **Shell agotó el tiempo**, **Fallo al leer el shell** | Acelera o arregla el perfil, o inicia Specrails desde un terminal |

Tras arreglar tu perfil, pulsa **Comprobar de nuevo**. Los valores nunca se muestran. En Windows, Specrails usa solo el entorno con el que se inició.

## Archivos .env en las copias de las Specs

En **Entorno ▸ Archivos de entorno en las copias de las Specs**, **Copiar los archivos .env de este proyecto a las copias de las Specs** copia los archivos `.env` ignorados de cada repositorio a la copia de cada Spec. Los agentes que trabajan ahí pueden leerlos; nunca se suben con commit ni se muestran en una revisión. Está desactivado por defecto.

## Elige qué pueden ver los agentes

**Entorno ▸ Entorno del agente** decide qué variables reciben los agentes del proyecto:

- **Heredar (predeterminado)**: todo con lo que se inició Specrails, más los nombres que añadiste.
- **Mínimo**: solo lo básico, el inicio de sesión del proveedor y los nombres que añadiste. Por ejemplo, se retienen las credenciales de la nube o de bases de datos.

Un cambio se aplica a los agentes que se inicien después. Si una herramienta deja de funcionar en Mínimo, añade el nombre de su variable.

## Haz que el trabajo pesado se turne {#work-slots}

Cuando varios agentes compilan o lanzan baterías de pruebas completas a la vez, la máquina se ralentiza para todos. **Entorno ▸ Plazas de ejecución** hace que ese trabajo se turne. Está desactivado hasta que añades una clase; **Añadir el preajuste heavy** añade una plaza compartida por todos los proyectos de esta máquina.

En cada clase, indica los **comandos** que siempre la usan (por nombre del ejecutable) y, si quieres, **líneas de comando** (`*` equivale a cualquier texto). Los agentes del proyecto los lanzan entonces como `sr-slot run <class> -- <command>`: espera mientras todas las plazas estén ocupadas y muestra su puesto en la cola. El panel **Recursos de la app** muestra quién ocupa cada plaza y quién espera, y puede liberar una plaza atascada.

## Elige la rama

**Rama ▸ Rama de integración** es de donde parte la rama de una Spec y a donde va su pull request. Déjala vacía para usar la rama por defecto del repositorio. Con varios repositorios, fija la de cada uno en **General ▸ Repositorios y carpetas**.

## Guía al agente

- **Instrucciones del agente**: cómo debe pensar y trabajar el agente en este proyecto. Sustituyen a las generales de la app, que se escriben en **Ajustes ▸ Proveedores de IA ▸ Agente de misiones**. También se respeta el `CLAUDE.md` o `AGENTS.md` propio del proyecto.
- **Comandos de verificación**: las comprobaciones que verifican una Spec. Consulta [las comprobaciones y reglas de tu proyecto](7-existing-projects.md).
- **Subagentes**: si los agentes pueden iniciar ayudantes que trabajan en paralelo. Cada uno gasta sus propios tokens.
- **Límites de gasto**: los límites diarios, semanales y mensuales del proyecto. Consulta [límites de gasto](../insights/1-spend-and-limits.md#daily-budget).
- **Reglas ▸ Reglas de un rail**: las reglas con las que empieza cada Spec nueva del proyecto. Consulta [reglas y límites](../building/2-rules-and-limits.md).
