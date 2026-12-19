# Añade plugins {#plugins}

Los plugins conectan Specrails con otras herramientas. Abre **Plugins** en la barra lateral izquierda para ver los que tienes y los que puedes añadir. Todos vienen con la app.

## El catálogo

| Plugin | Alcance | Qué hace |
| --- | --- | --- |
| **Headroom AI** | Todo Specrails | Envía las peticiones de Claude y Codex a través de un proxy local que ahorra tokens |
| **Tapflow** | Todo Specrails | Ejecuta simuladores de iPhone y emuladores de Android, para que los agentes puedan probar las apps móviles que construyen |
| **Jira** | Un proyecto | Mantiene las Specs de un proyecto sincronizadas con un [tablero de Jira](3-jira-integration.md) |
| **Serena** | Un proyecto | Ayuda al agente a orientarse en el código por símbolos y referencias, no solo por texto |

Un plugin **Global** se aplica en todas partes. Un plugin de **Proyecto** solo afecta a los proyectos donde lo configures.

Cada tarjeta tiene un botón: **Instalar**, **Gestionar** cuando ya está instalado, o **Revisar** cuando algo necesita tu atención.

## Headroom AI

Pulsa **Instalar** en la tarjeta. Luego abre **Gestionar** y actívalo para Codex, Claude o ambos; no pasa nada por él hasta que lo hagas. El panel muestra los tokens ahorrados en entrada y salida. **Desactivar todas las rutas** lo apaga y **Desinstalar Headroom** lo elimina. Si ya tenías Headroom instalado por tu cuenta, **Desvincular Headroom** deja de usarlo y no toca tu copia.

## Tapflow

Tapflow transmite el iOS Simulator y los emuladores de Android dentro de Specrails. Con él activado, un agente que construye una Spec puede ejecutar la app que construye y sus propias pruebas en un dispositivo. **Instalar** ejecuta la configuración de Tapflow, que puede pedirte la contraseña e instalar el SDK de Android. Después, **Activar Tapflow** mientras pruebas y **Desactivar Tapflow** al terminar; los dispositivos se inician cuando hacen falta. Necesita macOS en Apple Silicon.

## Serena

1. Pulsa **Instalar** en la tarjeta y elige el proyecto. Necesita Claude o Codex en ese proyecto.
2. Elige el **Proveedor de IA**, y comprueba **Archivos** (lo que cambiará en el proyecto) y **Prerrequisitos**. Serena necesita `uv`.
3. Pulsa **Instalar**.

Los agentes pueden usarlo en el siguiente turno de la misión. Si está instalado pero no funciona, el agente sigue sin él.

La línea **Estado** indica cómo está Serena en ese proyecto: *instalado*, *desactivado* (instalado, pero apagado), *degradado* (instalado, pero sin funcionar), *huérfano* (restos de una instalación interrumpida) o *no instalado*. Para apagarlo o desinstalarlo, díselo al agente en una misión de ese proyecto.

## Jira

Pulsa **Instalar** en la tarjeta, elige el proyecto y sigue los pasos. Cada proyecto se conecta a su propio tablero. Consulta [Jira](3-jira-integration.md).
