# Controla Specrails desde otra IA {#mcp-server}

El servidor MCP de Specrails permite que un asistente de IA como Claude Code o Codex trabaje con Specrails: leer tus proyectos, definir y construir Specs y seguir el trabajo. El agente de tus misiones usa las mismas herramientas.

## Conecta Claude Code o Codex

Specrails MCP está activado por defecto. Abre **Ajustes ▸ MCP** y pulsa **Conectar** junto a Claude Code o Codex, o ejecuta un comando en un terminal:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails se añade a la configuración propia del cliente, guarda una copia de seguridad del archivo, no escribe ningún token de acceso y comprueba la conexión al instante. Ejecutarlo otra vez no hace daño. Después, inicia una sesión nueva de Claude Code o Codex. **Copiar comando** te da el comando propio del cliente si prefieres ejecutarlo tú. Para otros asistentes, pulsa **Copiar configuración** en **Configuración del cliente**; no contiene ningún token.

`specrails-desktop mcp status` muestra qué clientes están instalados y conectados. Si algo no funciona, ejecuta `specrails-desktop mcp doctor`. Comprueba la app, el archivo del token de acceso, el puente y el Node que lo ejecuta, la entrada de cada cliente y una conexión real, y da la solución para cada problema. No cambia nada. Tras actualizar Node, pulsa **Conectar** de nuevo si tu asistente dejó de encontrar Specrails.

## Decide qué puede hacer un asistente

**Ajustes ▸ MCP** mantiene los asistentes conectados bajo cuatro niveles de permiso. **Lectura** está siempre activo; **Escritura**, **Lanzar IA** (construir Specs y otro trabajo que cuesta dinero) y **Destructivo** están activos por defecto, y puedes desactivar cualquiera de ellos. Una llamada que necesita un nivel desactivado se rechaza con un mensaje que lo nombra. Estos niveles también deciden qué puede hacer [Companion](4-mobile-companion.md).

**Preguntar antes de gastar** (en el mismo panel) es la cantidad a partir de la cual un asistente debe preguntarte antes de empezar trabajo de pago; las entregas, las pull requests y las eliminaciones siempre preguntan. Los asistentes reciben un único conjunto compacto de 11 herramientas, con siguientes pasos sugeridos y respuestas en tu idioma. Tus misiones también usan este conjunto.

Cada decisión te llega como un menú corto con la opción recomendada primero. Antes de algo irreversible, o de un trabajo de pago por encima de tu límite, el asistente te muestra una vista previa y pregunta; tu sí se aplica solo a esa acción exacta. El servidor MCP vive dentro de la app y solo escucha en tu ordenador, así que Specrails debe estar en marcha; aunque cierres la ventana, sigue en marcha en la barra de menús de un Mac, y en la bandeja en Windows y Linux.

Con un perfil en la nube, un asistente también puede ver qué hacen tus otros ordenadores y pedirles trabajo. Necesita tu sí cada vez para dejar entrar a un ordenador, para [pedirle algo a otro](../cloud/3-ask-another-computer.md), para seguir aquí lo que está construyendo, para quitar un proyecto de la nube y para borrar un perfil o la cuenta. Para que un ordenador acepte órdenes hay que activarlo en su propia ventana.

## Usa tus propios servidores MCP en las misiones

**Servidores MCP externos**, también en **Ajustes ▸ MCP**, pone tus propios servidores a disposición del agente de tus misiones. Marca un proveedor para activarlo, o usa **Añadir personalizado**. Las misiones usan estas herramientas sin preguntarte antes, así que añade solo servidores de confianza.

## Solo para agentes: conecta tu cliente

Cuando una persona le pide a un agente que se conecte, lee el [manual específico de conexión MCP](https://specrails.dev/for-agents/mcp.md). Cubre la conexión con un comando, el registro manual para Claude Code y Codex, la verificación y la resolución de problemas. La versión web es Markdown simple y no necesita JavaScript.

Mantén Specrails en marcha. Ningún token debe ir en la configuración del cliente. Registrarse no prueba que haya conexión: completa `initialize`, `tools/list` y una llamada de solo lectura, como `specrails_overview` con `{"action":"app"}`.

### Trabaja con varios repositorios

Un proyecto tiene un único conjunto de Specs. Una Spec puede nombrar varios repositorios, y la misma ruta en dos repositorios no es el mismo archivo.

### Define y construye una Spec

La conversación de una misión define un Intent; con tu sí pasa a ser una Spec. Después un agente la construye, en vivo en esa conversación o solo en un rail con sus reglas, y entregarla pasa por la comprobación de cada criterio y una revisión independiente. Un asistente lee una Spec con `specrails_specs` (`record`) y la espera con `specrails_wait`; el sí, y cualquier cambio de la Spec, siguen siendo cosa tuya.

### Lee el resultado

Que una llamada devuelva algo no prueba que la acción haya tenido éxito: lee sus errores e identificadores. Nunca adivines un id o una ruta a partir de una conversación antigua.
