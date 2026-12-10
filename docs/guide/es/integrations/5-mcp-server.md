# Controla Specrails desde otra IA {#mcp-server}

El servidor MCP de Specrails permite que un asistente de IA como Claude Code o Codex trabaje con Specrails: leer tus proyectos, escribir specs, lanzar rails y seguir el trabajo. El agente de tus misiones usa las mismas herramientas.

## Conecta Claude Code o Codex

Specrails MCP está activado por defecto. Abre **Ajustes ▸ MCP** y pulsa **Conectar** junto a Claude Code o Codex, o ejecuta un comando en un terminal:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails se añade a la configuración propia del cliente, guarda una copia de seguridad del archivo, no escribe ningún token de acceso y comprueba la conexión al instante. Ejecutarlo otra vez no hace daño. Después, inicia una sesión nueva de Claude Code o Codex. **Copiar comando** te da el comando propio del cliente si prefieres ejecutarlo tú. Para otros asistentes, pulsa **Copiar configuración** en **Configuración del cliente**; no contiene ningún token.

`specrails-desktop mcp status` muestra qué clientes están instalados y conectados. Si algo no funciona, ejecuta `specrails-desktop mcp doctor`. Comprueba la app, el archivo del token de acceso, el puente y el Node que lo ejecuta, la entrada de cada cliente y una conexión real, y da la solución para cada problema. No cambia nada. Tras actualizar Node, pulsa **Conectar** de nuevo si tu asistente dejó de encontrar Specrails.

## Decide qué puede hacer un asistente

**Ajustes ▸ MCP** mantiene los asistentes conectados bajo cuatro niveles de permiso. **Lectura** está siempre activo; **Escritura**, **Lanzar IA** (lanzar rails y ejecuciones que cuestan dinero) y **Destructivo** están activos por defecto, y puedes desactivar cualquiera de ellos. Una llamada que necesita un nivel desactivado se rechaza con un mensaje que lo nombra. Estos niveles también deciden qué puede hacer [Companion](4-mobile-companion.md). El agente de tus misiones sigue su propio [nivel de permiso](6-agent-chat.md).

**Preguntar antes de gastar** (en el mismo panel) es la cantidad a partir de la cual un asistente debe preguntarte antes de empezar un trabajo de pago; las fusiones, las pull requests y los borrados siempre preguntan. Con **Herramientas MCP simplificadas** activadas (lo habitual), los asistentes reciben un conjunto compacto de 15 herramientas, con siguientes pasos sugeridos y respuestas en tu idioma. Tus misiones también usan este conjunto.

Cada decisión te llega como un menú corto con la opción recomendada primero. Antes de algo irreversible, o de un trabajo de pago por encima de tu límite, el asistente te muestra una vista previa y pregunta; tu sí se aplica solo a esa acción exacta. El servidor MCP vive dentro de la app y solo escucha en tu equipo, así que Specrails debe estar en marcha; cerrar la ventana lo mantiene funcionando en la bandeja.

## Usa tus propios servidores MCP en las misiones

**Servidores MCP externos**, también en **Ajustes ▸ MCP**, pone tus propios servidores a disposición del agente de tus misiones. Marca un proveedor para activarlo, o usa **Añadir personalizado**. Las misiones usan estas herramientas sin preguntarte antes, así que añade solo servidores de confianza.

## Solo para agentes: conecta tu cliente

Cuando una persona le pide a un agente que se conecte, lee el [manual específico de conexión MCP](https://specrails.dev/for-agents/mcp.md). Cubre la conexión con un comando, el registro manual para Claude Code y Codex, la verificación y la resolución de problemas. La versión web es Markdown simple y no necesita JavaScript.

Mantén Specrails en marcha. Ningún token debe ir en la configuración del cliente. Registrarse no prueba que haya conexión: completa `initialize`, `tools/list` y una llamada de solo lectura, como `specrails_overview` con `{"action":"app"}`.

### Trabaja con varios repositorios

Un proyecto tiene un único backlog. Una spec puede nombrar varios repositorios, y la misma ruta en dos repositorios no es el mismo archivo. Usa rails y loops para cambiar varios repositorios.

### Dirige un Intent

Un agente puede llevar un Intent entero. `intent_start` envía su mensaje como primer turno. `intent_add_repository` añade un repositorio al Intent e `intent_launch_order` registra el orden entre las pull requests de los repositorios. `intent_hand_off` e `intent_relaunch` aceptan `options.verifyInCi` para dejar la verificación a la CI cuando una comprobación no puede ejecutarse aquí. La vista previa de Entregar nombra los repositorios que no tienen comprobación.

### Lee el resultado

Que una llamada devuelva algo no prueba que la acción haya tenido éxito: lee sus errores e identificadores. Nunca adivines un id o una ruta a partir de una conversación antigua.
