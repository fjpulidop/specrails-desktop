# Elige un modelo por rol

Planificar un cambio es más difícil que hacer una edición sencilla. Un perfil te permite dar a cada rol de agente el modelo que merece.

## Cambia un modelo

1. Abre la [página Agentes](1-meet-the-agents.md) y luego **Perfiles**.
2. Selecciona un perfil.
3. Elige un modelo para cada agente.
4. Pulsa **Guardar**.

La próxima ejecución con ese perfil usará los modelos nuevos. Las que ya empezaron conservan los suyos.

## Ten dos perfiles

Una forma sencilla de trabajar es **Duplicar** `default` dos veces y cambiar solo los modelos:

- `fast`: modelos más baratos, para cambios pequeños y seguros.
- `max`: tus modelos más potentes, para código desconocido o cambios grandes.

Los nombres usan minúsculas, dígitos y guiones. Un perfil debe conservar los tres roles; si algo falla, **Guardar** queda desactivado y te dice cuántos problemas debes corregir.

Deja un modelo potente en el revisor incluso en `fast`: es la última comprobación antes de que el resultado llegue a ti.

## Sin perfiles

También puedes elegir la [IA y el modelo de un rail](../pipeline/4-picking-an-engine-per-rail.md). Para tus propios loops, define los agentes y sus modelos en el [Loop Builder](../pipeline/5-the-loop-builder.md).
