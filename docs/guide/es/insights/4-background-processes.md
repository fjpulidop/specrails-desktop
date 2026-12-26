# Procesos en segundo plano

Cuando un agente inicia algo que sigue funcionando, como el servidor de tu app, Specrails le sigue la pista: puedes leer su salida, abrir la app y detenerlo.

## Mira qué se está ejecutando

Pulsa **Procesos**, junto al cuadro de mensaje de una misión. Lista lo que se ejecuta ahora y lo que se ejecutó antes. Haz clic en un proceso para ver sus logs; puedes buscar en ellos, pausar la vista y copiar o descargar lo que se muestra.

Si el proceso sirve tu app, **Direcciones de la app** tiene el enlace para este ordenador y, cuando el agente lo expuso, el de **Tu red**, para abrirla en tu móvil.

La copia de cada Spec tiene su propio bloque de puertos, así que dos Specs que se construyen a la vez pueden ejecutar cada una su app sin chocar. Consulta [copias de trabajo y puertos](../building/5-checkouts-and-ports.md#ports).

Specrails conserva el historial hasta 30 días, y no sin límite: lo más antiguo se va primero. Borrar una misión o un proyecto borra también su historial.

## Detén un proceso

Pulsa **Detener proceso**. Si falla, inténtalo de nuevo. Cuando una Spec se cierra o se descarta, se detienen los procesos que su construcción dejó funcionando.

**Desconectado** significa que Specrails se reinició y ya no vigila ese proceso. Puede seguir ejecutándose, así que compruébalo tú mismo; Specrails no lo detendrá por ti.

## Mira qué está usando la app

Mientras hay trabajo en marcha, la barra de estado muestra **Recursos de la app**. Haz clic para ver la CPU y la memoria de todo lo que ha iniciado Specrails.

## Mantén el ordenador despierto

Un ordenador en reposo detiene a los agentes. En la app de escritorio, activa **Mantener el ordenador despierto** en **Recursos de la app**, o búscalo en la paleta de comandos (**Cmd+K**, o **Ctrl+K** en Windows y Linux). La pantalla aún puede apagarse. Una taza en la barra de estado indica que está activado; haz clic en ella para permitir de nuevo el reposo.
