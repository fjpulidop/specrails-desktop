# Qué es Specrails

Specrails es una app para convertir una idea de software en una spec precisa, una implementación y una entrega que puedes revisar. Empiezas en Misión, donde trabajas hablando con un agente. El Tablero muestra el mismo proyecto como specs y rails. Consulta [Misión y Tablero](5-the-dashboard-tour.md).

## Tu primer camino

1. Instala la app e inicia sesión en un proveedor de IA.
2. Prueba el [proyecto de ejemplo](3-try-the-sample-project.md), [añade tu propio proyecto](4-adding-your-first-project.md) o [crea un producto nuevo](8-create-a-new-product.md) a partir de una idea.
3. Abre una misión y describe el problema. El agente acuerda contigo un [intent](../missions/6-intent-mode.md) antes de escribir una spec.
4. Explora el cambio con el agente, o delega la spec a un rail y sigue sus evidencias.
5. Revisa cada repositorio afectado antes de aceptar su entrega.

Una misión puede explorar, inspeccionar archivos, manejar el navegador y supervisar procesos, además de implementar. Una spec recoge qué debe cambiar; un loop define cómo avanza el trabajo. Son decisiones distintas.

## Qué se ejecuta dónde

Specrails es una sola app. Desktop incluye su motor, **Specrails Core**: cuando añades un proyecto, Desktop usa Core para preparar los archivos de flujo que necesita tu proveedor, y el loop Implement integrado usa Core para planificar, desarrollar, verificar y revisar el cambio antes de devolver el resultado a Desktop. Desktop se encarga de todo lo demás: misiones, el Tablero, worktrees, commits, pull requests e historial.

Desktop y Core funcionan con un CLI de programación que instalas y en el que inicias sesión (como Claude Code o Codex CLI), o con un motor local compatible con OpenAI que conectas. Que el historial del proyecto sea local no significa que las llamadas al modelo se queden en tu equipo: las llamadas al proveedor y las integraciones configuradas pueden enviar contexto y generar costes.

## Core viene integrado en Desktop

Core no es un producto aparte. No lo instalas, no lo ejecutas desde una terminal ni lo añades a tus repositorios. Desktop incluye una versión probada; **Ajustes ▸ Actualizaciones ▸ Specrails Core** muestra la versión en uso y aplica las actualizaciones de Core a todos tus proyectos. Consulta [actualizaciones](../settings/5-updates.md).

Esta guía describe el flujo actual del producto. Comprueba tu versión instalada y las [notas de la versión](https://github.com/fjpulidop/specrails-desktop/releases) si falta algún control.

Continúa con la [instalación](2-installing-and-first-run.md) o con [tu primera misión](../missions/1-first-mission.md).
