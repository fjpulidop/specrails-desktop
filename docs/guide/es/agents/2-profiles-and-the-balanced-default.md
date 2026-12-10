# Usa perfiles

Un perfil guarda qué modelo usa cada rol de agente, así que puedes elegir un conjunto de modelos por rail. Los perfiles son opcionales: sin uno, cada rol usa su modelo habitual.

## Crea tu primer perfil

Abre la [página Agentes](1-meet-the-agents.md) y su pestaña **Perfiles**. Si aún no hay perfiles, elige uno:

- **Migrar desde los agentes actuales** crea un perfil llamado `default` con los tres roles y el modelo por defecto de tu proveedor. Empieza por aquí.
- **Perfil en blanco** empieza vacío.

Los perfiles funcionan con Claude. Codex y los motores locales no los usan.

## Úsalo en un rail

Cuando un proyecto tiene un perfil, sus rails muestran un selector de perfil si ejecutan Implement con Claude. Elige un perfil, o **Sin perfil**; el rail lo recuerda.

La elección queda fijada al lanzar. Editar o borrar un perfil después no cambia una ejecución que ya empezó.

Si no eliges ninguno, Specrails usa el perfil llamado `default`, si existe.

## Compáralos

Ejecuta specs parecidas con perfiles distintos y abre la pestaña **Uso**. Muestra los trabajos de cada perfil, cuántos terminaron bien, cuánto tardaron y los tokens que gastaron. Un modelo más barato que necesita más reintentos puede no ahorrar nada.

Siguiente: [elige un modelo por rol](3-customizing-models-per-agent.md).
