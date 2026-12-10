# Usar perfis

Um perfil guarda o modelo que cada papel de agente usa, para poder escolher um conjunto de modelos por rail. Os perfis são opcionais: sem um, cada papel usa o seu modelo habitual.

## Criar o primeiro perfil

Abra a [página Agentes](1-meet-the-agents.md) e o separador **Perfis**. Se ainda não houver perfis, escolha uma opção:

- **Migrar a partir dos agentes atuais** cria um perfil chamado `default` com os três papéis e o modelo predefinido do seu fornecedor. Comece por aqui.
- **Perfil em branco** começa vazio.

Os perfis funcionam com o Claude. O Codex e os motores locais não os usam.

## Usá-lo num rail

Quando um projeto tem um perfil, os seus rails que executam o Implement com o Claude mostram um seletor de perfil. Escolha um perfil ou **Sem perfil**; o rail memoriza a escolha.

A escolha fica fixa no lançamento. Editar ou apagar um perfil mais tarde não altera uma execução que já começou.

Se não escolher nenhum, o Specrails usa o perfil chamado `default`, se existir.

## Compará-los

Execute specs parecidas com perfis diferentes e abra o separador **Utilização**. Mostra os jobs de cada perfil, quantos tiveram êxito, quanto tempo demoraram e os tokens que usaram. Um modelo mais barato que precise de mais repetições pode não poupar nada.

A seguir: [escolher um modelo por papel](3-customizing-models-per-agent.md).
