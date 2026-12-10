# Añade agentes personalizados

Un agente personalizado es un rol que escribes tú, por ejemplo uno que revise la seguridad o los cambios en la base de datos. Añádelo cuando pidas una y otra vez el mismo trabajo especializado.

## Crea uno

Abre la [página Agentes](1-meet-the-agents.md) y luego **Catálogo**. Elige cómo empezar:

- **Plantilla**: una biblioteca de agentes listos para ingeniería, tests, seguridad, producto y más. Pulsa **Abrir en el Studio →** para adaptar uno.
- **Generar**: describe el agente y Claude te prepara un borrador.
- **En blanco**: escríbelo desde cero.

Su nombre debe empezar por `custom-`. Revisa el texto y guárdalo. Después, **Edición IA** te ayuda a mejorarlo.

Los tres roles integrados también están en el catálogo, de solo lectura. **Duplica** uno para partir de él.

## Escribe uno bueno

Dale una sola tarea concreta. Indica qué debe mirar, qué debe hacer y qué debe responder. Por ejemplo: «Compara un cambio de API con el código que la llama y enumera todas las incompatibilidades».

## Úsalo

Añade el agente a un [perfil](2-profiles-and-the-balanced-default.md) y una regla de enrutado que indique qué tareas recibe. El trabajo sin una regla que coincida va al desarrollador. Si ninguna regla apunta a tu agente, Specrails te avisa al guardar.

Los agentes personalizados pertenecen al proyecto y se guardan con los datos propios de Specrails, no en tu repositorio. Inclúyelos en tu [copia de seguridad](../settings/4-where-your-data-lives.md).
