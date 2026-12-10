# Borradores, contratos y alcance congelado

Un borrador es una spec en la que todavía trabajas. Cuando lanzas una spec, la ejecución conserva su propia copia, así que editar la spec después no cambia el trabajo que ya está en marcha.

## Borradores

Pulsa **Guardar como borrador** en una conversación de [Explore](3-add-spec-explore-mode.md) para conservarla para más tarde. El borrador aparece en el tablero con la etiqueta **Borrador** y puede no tener prioridad todavía. **Seguir editando** reabre la conversación donde la dejaste. Los borradores nunca se borran automáticamente.

## La Contract Layer

La Contract Layer es un añadido opcional que hace una spec más precisa para los agentes. Tiene cinco secciones:

- **Contrato de nombres**: los nombres exactos que usar.
- **Formas de datos**: qué aspecto tienen los datos.
- **Máquina de estados**: los estados por los que pasa la funcionalidad.
- **Invariantes**: lo que siempre debe cumplirse.
- **Lista de archivos a tocar**: los archivos que debería cambiar.

Ayuda más cuando el cambio tiene que encajar de cerca con código existente. Un cambio pequeño e independiente no la necesita.

Para añadirla, activa **Enriquecer con Contract Layer** en **Ajuste fino** al crear la spec, o elige **Max** o **Desktop** en [el control deslizante de contexto](3-add-spec-explore-mode.md#context-scope). Si falla, un mensaje ofrece **Reintentar**. En la spec, un bloque **Contract Layer** muestra cuántas de las cinco secciones tienen contenido.

Trata la lista de archivos como una propuesta, no como un hecho.

## Cambia una spec que ya se está ejecutando

Editar la spec cambia las ejecuciones futuras, no la que está en curso. Para corregir trabajo ya hecho, usa **Pedir cambios** en su [entrega](../missions/3-review-and-delivery.md) o [añade un anexo](1-specs-and-the-backlog.md) a la spec. Para un objetivo distinto, actualiza la spec y lánzala de nuevo.
