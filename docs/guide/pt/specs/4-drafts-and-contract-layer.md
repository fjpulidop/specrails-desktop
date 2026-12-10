# Rascunhos, contratos e âmbito congelado

Um rascunho é uma spec em que ainda está a trabalhar. Quando lança uma spec, a execução guarda uma cópia própria, por isso editar a spec mais tarde não altera o trabalho já em curso.

## Rascunhos

Escolha **Guardar como rascunho** numa conversa [Explore](3-add-spec-explore-mode.md) para a guardar para mais tarde. O rascunho aparece no quadro com a etiqueta **Rascunho** e pode ainda não ter prioridade. **Continuar a editar** volta a abrir a conversa onde a deixou. Os rascunhos nunca são apagados automaticamente.

## A Contract Layer

A Contract Layer é um complemento opcional que torna uma spec mais precisa para os agentes. Tem cinco secções:

- **Contrato de nomes**: os nomes exatos a usar.
- **Formatos de dados**: o aspeto dos dados.
- **Máquina de estados**: os estados por que a funcionalidade passa.
- **Invariantes**: o que tem de ser sempre verdade.
- **Lista de ficheiros a alterar**: os ficheiros que deve mudar.

Ajuda mais quando a alteração tem de encaixar bem no código existente. Uma alteração pequena e independente não precisa dela.

Para a acrescentar, ative **Enriquecer com Contract Layer** em **Ajuste fino** ao criar a spec, ou escolha **Máx** ou **Desktop** no [seletor de contexto](3-add-spec-explore-mode.md#context-scope). Se falhar, uma mensagem oferece **Repetir**. Na spec, um bloco **Contract Layer** mostra quantas das cinco secções têm conteúdo.

Trate a lista de ficheiros como uma proposta, não como um facto.

## Alterar uma spec que já está a correr

Editar a spec altera as execuções futuras, não a que está em curso. Para corrigir trabalho já feito, use **Pedir alterações** na respetiva [entrega](../missions/3-review-and-delivery.md) ou [adicione um adendo](1-specs-and-the-backlog.md) à spec. Para um objetivo diferente, atualize a spec e lance-a de novo.
