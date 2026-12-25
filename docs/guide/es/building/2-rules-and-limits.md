# Reglas y límites

Una Spec construida sola es la Spec más sus reglas, y nada más. El agente resuelve todo lo demás por su cuenta; si seguir supusiera romper una regla, se para y dice cuál. Solo tú cambias las reglas: el agente que construye la Spec no puede.

## Las reglas de un rail

| Regla | Qué significa | Por defecto |
| --- | --- | --- |
| **Límite** | El tiempo máximo que el agente puede trabajar y lo máximo que puede gastar en esta Spec. El tiempo esperando un límite de uso o la red no cuenta | Cuatro horas de trabajo, sin límite de gasto |
| **La máquina** | Nada de sudo, nada de configuración del sistema, nada de descargas a ciegas, nada de credenciales. Instala herramientas solo para el usuario actual | Estricta |
| **No bajar el listón** | Nunca pasa borrando o desactivando tests ni bajando un umbral. Un test equivocado se corrige, y lo dice | Activada |
| **Lo que solo tiene una persona** | Claves, cuentas, pagos, permisos de otros. Se para y dice lo que necesita | Se para |
| **Sin avance** | El mismo fallo una y otra vez: primero un aviso para que cambie de enfoque, después se para | Un aviso a la tercera repetición, una parada a la sexta |
| **Fallo de Specrails** | Cuando falla el propio Specrails, lo reintenta y después se para. Nunca lo rodea | Un reintento |

Las mismas reglas valen en vivo, salvo que en vivo no hay límite de tiempo ni de gasto a menos que pongas uno.

## Cámbialas para una Spec

Cada regla se puede cambiar para una Spec: antes de que vaya a un rail (**Límites…** en el Intent, **Que se construya sola…** en una Spec guardada), con **Relanzar con más margen…** o con **Cambiar sus reglas**. Algunos ejemplos:

- **Límite**: más, menos o ninguno.
- **La máquina**: **Permitido solo para esta Spec**, una línea por cada instalación o acceso que necesite. Permite algo concreto en lugar de relajar toda la regla: es tu ordenador y nadie está mirando.
- **No bajar el listón**: desactivada, para una Spec que quita una función y sus tests.
- **Lo que solo tiene una persona**: **Entregado de antemano**, una línea por cada cosa que va a necesitar y dónde encontrarla.
- **Sin avance**: cambia **Avisar a las** y **Parar a las**, o desactívala.
- **Fallo de Specrails**: más **Reintentos**.

Cada cambio queda escrito en la Spec, marcado como **cambiada para esta Spec**, y aparece en su pull request.

## Los valores por defecto del proyecto

Toda Spec nueva empieza con las reglas del proyecto. Cámbialas en **Ajustes del proyecto ▸ Reglas ▸ Reglas de un rail**, o marca **Usar también estas reglas en las próximas Specs de este proyecto** al lanzar una. **Volver a las de Specrails** restaura los valores por defecto.

## Límites de gasto

El límite de la Spec es solo para esa Spec. Los [límites de gasto](../insights/1-spend-and-limits.md#daily-budget) diarios, semanales y mensuales, del proyecto y de toda la app, están por encima. Mientras uno está agotado:

- Los rails esperan (**Esperando a que se renueve o se suba un límite de gasto.**) y siguen solos en cuanto se renueva o lo subes.
- Se rechaza lanzar una Spec para que se construya sola.
- Construir en vivo sigue: tú estás delante.

## Las barandillas que nunca cambian

Algunas cosas no son reglas sino cómo está hecho Specrails, en vivo o solo: mientras se define, el agente no puede cambiar nada; solo construye en su propio checkout; no puede guardar una Spec, cambiar sus reglas, dar un criterio por cumplido sin una prueba que pase ni aprobar su propia revisión; y solo Specrails hace commit, push y abre la pull request. Consulta también la [política de seguridad de los agentes](6-agent-safety-policy.md).
