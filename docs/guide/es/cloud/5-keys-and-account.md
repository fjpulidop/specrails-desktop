# Qué guarda la nube, y cómo dejarla {#keys-and-account}

Specrails Cloud guarda una copia cifrada de lo que hay en tus perfiles. Esta página dice qué guarda y durante cuánto tiempo, quién tiene las claves y cómo sacar un ordenador, un proyecto o todo.

## Qué guarda {#what-is-kept}

| Qué | Durante cuánto tiempo |
| --- | --- |
| Tus perfiles y lo que hay en ellos, cifrado | Hasta que lo saques, o borres el perfil o la cuenta |
| Tu nombre de GitHub, y el nombre y el tipo de cada ordenador y teléfono, con cuándo se vio por última vez, también de los que has quitado | Hasta que borres la cuenta |
| Lo que se piden entre sí tus ordenadores y móviles, cifrado | Ocho días. Lo más antiguo se borra poco a poco, cada vez que uno de ellos pide algo |
| Lo que tus ordenadores necesitan para enviar avisos a un teléfono, cifrado | Hasta que los desactives, cierres la sesión en el teléfono o lo quites |
| Las copias diarias de todo ello | Unas cinco semanas |

El servidor no puede leer tus proyectos, ni siquiera sus nombres. Sí ve cuántas piezas tiene cada perfil, su tamaño, cuándo cambian y qué ordenador las cambia. El resto está en la [política de privacidad](https://specrails.dev/privacy).

## Claves y letras {#keys}

Cada perfil tiene sus claves, y solo las tienen los ordenadores y teléfonos que dejas entrar.

Comparar las letras es la forma de saber que el otro es tuyo, sin nadie en medio. Se hace una vez en cada uno de los dos. Hasta entonces, ninguno le da al otro las claves nuevas cuando cambian, y ninguno acepta órdenes del otro. Si dos de tus ordenadores no lo han hecho, elige **Comparar letras…** en **Ajustes ▸ Perfiles**.

Las claves cambian solas cuando quitas un ordenador o un móvil, no cuando solo se cierra la sesión en él. También puedes elegir ahí **Cambiar las claves ahora…**. En ese caso, tu código de recuperación sigue sirviendo.

## Quita un ordenador o un teléfono {#remove}

Hazlo cuando pierdas uno, lo vendas o dejes de usarlo. En **Ajustes ▸ Perfiles**, en **Tus ordenadores** o **Tus teléfonos**, abre su menú y elige **Quitar**.

- Deja de recibir cambios, y nada de lo que se escriba desde entonces se abre en él.
- Lo que ya se había descargado se queda en él, y sus proyectos también.
- Si tenías un código de recuperación, deja de servir y recibes uno nuevo justo después.
- Un teléfono que además habías emparejado con un ordenador sigue emparejado. Quítalo también en **Ajustes ▸ Móvil**, en cada ordenador con el que lo emparejaste.

## Déjala, en parte o del todo {#leave}

Todo esto está en **Ajustes ▸ Perfiles**:

| Elige | Qué pasa |
| --- | --- |
| **Dejar de compartir aquí**, en un proyecto | En este ordenador sigue como proyecto local. La nube y tus otros ordenadores lo conservan |
| **Quitar de la nube**, en un proyecto | Sale del perfil para todos tus ordenadores. Cada uno que lo tenga conserva su copia, como proyecto local. Si no lo tiene abierto ninguno, se pierde |
| **Borrar el perfil** | Desaparece de la nube. Sus proyectos se quedan en cada ordenador que los tenga, como proyectos locales. El que no tenga abierto ninguno se pierde |
| **Cerrar sesión** | Tus proyectos se quedan en este ordenador como proyectos locales. La nube y tus otros ordenadores conservan los suyos |
| **Borrar la cuenta…** | Se borran tus perfiles, el código de recuperación y tu nombre de GitHub, para todos tus ordenadores y móviles |

Nada de esto quita un proyecto de un ordenador. Donde sigue como proyecto local, deja de recibir cambios.

## Borra la cuenta {#delete-account}

Elige **Borrar la cuenta…** y escribe tu nombre de GitHub. Se borran los perfiles con todo lo que tienen, el código de recuperación y tu nombre de GitHub. No se puede deshacer, y las copias diarias del servidor tardan hasta unas cinco semanas en olvidarlo. La empresa que aloja el servidor hace también sus propias copias, y queda una línea con un número al azar y la fecha: lo explica la [política de privacidad](https://specrails.dev/privacy).

Antes, Specrails te dice qué falta en este ordenador, como un proyecto que nunca abriste aquí: solo estará en los ordenadores que lo tengan. Si lo quieres, ábrelo aquí antes de seguir.

## Bueno saberlo

- **Crea el código de recuperación antes de necesitarlo.** Si pierdes todos los ordenadores y no tienes código, nadie puede abrir tus perfiles en uno nuevo.
- **El último ordenador.** Si solo este puede abrir tus perfiles y no hay código, al cerrar sesión se pierde lo que hay en la nube. Specrails te avisa antes.
- **Un ordenador o un teléfono tuyo desbloqueado** le enseña a quien lo tenga lo mismo que a ti. De eso el cifrado no te protege.
- **Quitar un proyecto de Specrails** en un ordenador no lo saca de la nube: puedes volver a abrirlo ahí.
