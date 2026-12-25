# Qué es Specrails

Specrails convierte lo que quieres en un cambio que puedes comprobar. Hablas con un agente en una **misión** hasta que lo que quieres está claro, lo guardas como una **Spec**, y un agente la construye en su propia copia de tu código hasta entregarla como una pull request.

## El camino de un cambio

1. **Habla.** Abre una misión y di lo que quieres. El agente lee tu proyecto y te pregunta lo que necesita. Consulta [tu primera misión](../missions/1-first-mission.md).
2. **Define.** El agente lo pone por escrito como un **Intent**: qué será cierto cuando esté terminado y cómo se comprueba cada cosa. Respondes lo que solo tú puedes decidir y dices que sí una sola vez: pasa a ser una **Spec**. Consulta [del Intent a la Spec](../missions/2-from-intent-to-spec.md).
3. **Construye.** Un agente construye la Spec en su propia rama, en su propio checkout: **en vivo**, contigo en la conversación, o **solo, en un rail**, dentro de las reglas que pongas. Consulta [en vivo o solo](../building/1-live-or-alone.md).
4. **Entrega.** El agente demuestra cada criterio, Specrails pasa las comprobaciones del proyecto, otro agente revisa el cambio y el trabajo se entrega como una pull request en borrador. Consulta [verificación, revisión y entrega](../building/3-verification-review-and-delivery.md).
5. **Decide.** Fusionas la pull request, o cierras o descartas la Spec. Lo que espera por ti aparece en [Pendientes](7-the-inbox.md).

El agente trabaja en su propio checkout, nunca en la carpeta de tu proyecto, y nada llega a tu rama principal salvo que lo fusiones tú.

## Qué funciona dónde

Specrails es una sola app. Trabaja a través de un CLI de programación que instalas y en el que inicias sesión (Claude Code, Codex, Gemini o Kimi) o a través de un motor local que conectas. Su motor, **Specrails Core**, viene incluido: nunca lo instalas ni lo añades a tus repositorios. **Ajustes ▸ Actualizaciones ▸ Specrails Core** muestra la versión en uso. Consulta [actualizaciones](../settings/5-updates.md).

Tus proyectos, misiones y Specs se guardan en tu ordenador. Las llamadas al modelo van al proveedor que elijas y pueden costar dinero. Consulta [dónde viven tus datos](../settings/4-where-your-data-lives.md).

Si trabajas en más de un ordenador, un [perfil en la nube](../cloud/1-profiles.md) mantiene al día en todos ellos los proyectos que elijas, cifrados, y te los enseña en el móvil.

Sigue con la [instalación](2-installing-and-first-run.md).
