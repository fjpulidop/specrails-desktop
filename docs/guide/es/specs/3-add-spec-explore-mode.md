# Da forma a una spec en Explore

Explore es una conversación con la IA junto a un borrador de la spec. Úsalo cuando necesitas investigar o decidir algo antes de construir.

## Empieza la conversación

1. Pulsa **Nueva spec** y elige **Explore**.
2. Describe la idea, por vaga que sea. **Desde una web** abre una página web y te deja capturar parte de ella.
3. Pulsa **Continuar**.

Pide a la IA que mire cómo funcionan las cosas hoy y que compare opciones. Responde a las preguntas que cambian el diseño.

## Elige cuánto ve la IA {#context-scope}

Antes de continuar, abre la línea **Contexto:** y mueve el control deslizante:

| Nivel | Qué puede leer la IA |
| --- | --- |
| **Mínimo** | Solo tu mensaje. El más rápido y barato |
| **Ligero** | También tus specs |
| **Estándar** | También las specs OpenSpec del proyecto |
| **Amplio** | También el código del proyecto |
| **Max** | Igual que Amplio, y añade una [Contract Layer](4-drafts-and-contract-layer.md) al guardar |
| **Desktop** | Igual que Max, más los servidores MCP del proyecto y los que aprobaste |

Cada paso cuesta más; la línea muestra una estimación cuando la hay. **Ajuste fino** activa o desactiva cada opción a mano. Algunos motores no admiten todas.

## Edita el borrador

El borrador de la derecha cambia mientras conversas, y puedes editarlo directamente: título, prioridad, repositorios, etiquetas, descripción, criterios de aceptación y **Fuera de alcance**.

Léelo antes de guardar. Poder leer un repositorio no significa que la spec pueda cambiarlo: solo cuentan los repositorios seleccionados en el borrador.

## Guárdala

- **Crear spec** la añade al backlog, o **Actualizar spec** si estabas editando una existente.
- **Revisión** muestra primero qué va a cambiar.
- **Guardar como borrador** conserva la conversación como una spec en borrador. Ábrela más tarde con **Seguir editando**.
- Minimizar mantiene la conversación a mano sin guardar una spec.

Cuando esté lista, ponla en [un rail](../pipeline/1-rails-and-jobs.md).
