# Conecta un proveedor de IA {#ai-providers}

Specrails funciona con la IA que ya tienes: un CLI de programación con sesión iniciada en tu ordenador, como Claude Code o Codex, o un modelo que ejecutas tú mismo. La cuenta con tu proveedor y su facturación siguen siendo tuyas.

## Conecta un CLI

1. Instala el CLI con sus instrucciones oficiales e inicia sesión con la cuenta que quieras usar.
2. Abre **Ajustes ▸ Proveedores de IA**. Specrails encuentra los CLI de este ordenador y muestra si cada uno tiene la sesión iniciada.
3. Elige el proveedor y el modelo en una misión o en un rail.

Tener la sesión iniciada no garantiza cuota para la siguiente llamada. Si una llamada falla por el inicio de sesión o por una versión antigua, arréglalo antes de volver a lanzar trabajo.

## Mira cuánto te queda del plan

La barra de estado muestra un anillo pequeño por proveedor que se llena a medida que usas tu suscripción. Haz clic para ver cada ventana de uso y cuándo se reinicia. **Ajustes ▸ Uso de suscripciones** muestra lo mismo con más detalle. Las cifras incluyen lo que usas fuera de Specrails.

## Añade un motor local

Un motor local es cualquier servidor con un endpoint compatible con OpenAI, como Ollama, llama.cpp, LM Studio o vLLM.

1. En **Ajustes ▸ Proveedores de IA**, pulsa **Mostrar conexiones de proveedores** y luego **Añadir motor local**.
2. Introduce un id y la **URL base de la API**, por ejemplo `http://127.0.0.1:11434/v1`.
3. Si el servidor necesita una clave, introduce el **nombre** de la variable de entorno que la contiene. Specrails nunca guarda la clave.
4. Pulsa **Probar conexión**. Lista los modelos que ofrece el servidor.
5. Elige un **Modelo por defecto** y guarda.

El motor queda disponible en los rails, en Añadir spec y en las misiones.

- **Ventana de contexto (tokens)** debe coincidir con el tamaño real de tu servidor. Las misiones necesitan una grande: 64k tokens o más.
- **Bucle del agente** es **Compacto** para modelos pequeños (de menos de unos 30B) o **Libre** para los potentes. **Recomendado para modelos pequeños** fija las opciones que mejor funcionan con modelos de 7–14B.
- El **coste** sigue siendo desconocido salvo que indiques tarifas; entonces se marca como estimado.
- Los perfiles de agentes, los roles personalizados y los adjuntos no funcionan con motores locales.

La calidad depende del modelo. Pruébalo en una sesión de Explore antes de darle una implementación entera.

Si la app dice que la variable no está definida, es porque una app abierta desde el Dock, el Finder o el menú Inicio no ve las variables de tu shell. Defínela en todo el sistema o inicia Specrails desde un terminal que la tenga.

## Qué sale de tu ordenador

Specrails guarda sus registros en tu ordenador. El proveedor que elijas recibe los mensajes, los archivos y las referencias que necesita una petición. Un motor local los recibe en tu propio servidor.

Los proveedores difieren en lo que admiten, como el esfuerzo de razonamiento o guiar una respuesta en curso. Consulta [elegir un motor por rail](../pipeline/4-picking-an-engine-per-rail.md) y [conectores y sub-agentes en las misiones](6-agent-chat.md).
