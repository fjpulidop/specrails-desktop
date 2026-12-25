# Las comprobaciones y reglas de tu proyecto {#existing-projects}

Un proyecto que ya existe tiene sus propios tests, compilaciones y reglas escritas. Specrails los usa para verificar cada Spec, así que el trabajo del agente se mide con el mismo listón que el tuyo.

## Comandos de verificación

**Ajustes del proyecto ▸ Comandos de verificación** lista, por repositorio, las comprobaciones que verifican una Spec: tests, comprobaciones de tipos, una compilación. Cada [verificación](../building/3-verification-review-and-delivery.md) los ejecuta sobre el checkout de la Spec, y un fallo causado por el cambio retiene la entrega.

- **Detectar comprobaciones del proyecto** los rellena a partir de lo que el proyecto ya define.
- **Comandos de preparación** se ejecutan antes de cada verificación, en el checkout, por ejemplo para instalar un navegador que necesitan los tests. Haz que se puedan ejecutar de nuevo sin problema.
- Sin comandos, Specrails usa las comprobaciones que encuentra en el repositorio y, si no hay, las que propone el agente. La entrega lo dice, para que puedas guardarlas aquí.
- Los comandos escritos en [otro de tus ordenadores](../cloud/2-several-computers.md) no se ejecutan en este hasta que los aceptas aquí.

## Reglas del proyecto {#project-rules}

**Ajustes del proyecto ▸ Reglas ▸ Reglas del proyecto** lista las comprobaciones que tu proyecto ya ejecuta (lint, comprobaciones de tipos, tests, CI) y cada regla escrita en archivos como `CLAUDE.md` o `AGENTS.md`, clasificadas en:

- **Aplicada**: una comprobación ya lo garantiza.
- **Automatizable**: una comprobación podría.
- **Solo humana**: alguien tiene que mirarlo.

Las reglas que todavía no se han clasificado (por ejemplo justo después de añadir el proyecto, cuando el inventario se ejecuta sin proveedor) aparecen como **Sin clasificar**; **Volver a inventariar** con un proveedor configurado las clasifica. Cuando un proyecto todavía no tiene comandos de verificación, **Comandos de verificación** ofrece primero las comprobaciones encontradas aquí.

La misma sección contiene **Reglas de un rail**: el límite y las demás reglas con las que empieza cada Spec nueva del proyecto. Consulta [reglas y límites](../building/2-rules-and-limits.md).
