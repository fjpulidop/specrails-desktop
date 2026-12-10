# Acrescentar agentes personalizados

Um agente personalizado é um papel que você escreve, por exemplo um que reveja alterações de segurança ou de bases de dados. Acrescente-o quando pedir sempre o mesmo trabalho especializado.

## Criar um

Abra a [página Agentes](1-meet-the-agents.md) e depois **Catálogo**. Escolha como começar:

- **Modelo**: uma biblioteca de agentes prontos para engenharia, testes, segurança, produto e mais. Escolha **Abrir no Studio →** para adaptar um.
- **Gerar**: descreva o agente e o Claude cria um rascunho.
- **Em branco**: escreva-o de raiz.

O nome tem de começar por `custom-`. Reveja o texto e guarde. Mais tarde, a **Edição com IA** ajuda-o a melhorá-lo.

Os três papéis de base também estão no catálogo, só de leitura. **Duplique** um para começar a partir dele.

## Escrever um bom agente

Dê-lhe uma tarefa estreita. Diga o que deve analisar, o que tem de fazer e o que tem de responder. Por exemplo: "Compara uma alteração de API com o código que a chama e lista todas as incompatibilidades."

## Usá-lo

Acrescente o agente a um [perfil](2-profiles-and-the-balanced-default.md) e uma regra de encaminhamento que diga que tarefas recebe. O trabalho sem uma regra correspondente vai para o programador. Se nenhuma regra apontar para o seu agente, o Specrails avisa-o ao guardar.

Os agentes personalizados pertencem ao projeto e ficam guardados com os dados do próprio Specrails, não no seu repositório. Inclua-os na sua [cópia de segurança](../settings/4-where-your-data-lives.md).
