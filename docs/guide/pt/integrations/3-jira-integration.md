# Manter o Jira associado ao projeto

A integração com o Jira liga as Specs de um projeto aos tickets de um projeto Jira. Cada ticket acompanha a sua Spec à medida que é construída. Um projeto com vários repositórios continua a ter uma só ligação ao Jira.

## Configurar o mapeamento

Abra **Plugins**, escolha **Instalar** no cartão do Jira (**Gerir** se outro projeto já o usar) e escolha o projeto. O assistente tem quatro passos: ligar a sua conta (o URL do Jira mais o e-mail da conta e um token de API no Jira Cloud, ou um token de acesso pessoal no Jira Data Center), escolher o projeto Jira, mapear os estados (opcional; caso contrário são associados por categoria) e **Ligar**. O token é guardado cifrado no seu computador.

Um projeto sincroniza com um projeto Jira; projetos diferentes podem usar projetos Jira diferentes. Os tickets do Jira aparecem no Quadro com a respetiva chave e **Abrir no Jira**.

## O ticket acompanha a Spec

| A Spec | O seu ticket do Jira |
| --- | --- |
| Um Intent é guardado como Spec | É criado um ticket novo |
| Começa a ser construída, em direto ou sozinha | Passa para em curso |
| É entregue | Passa para o seu estado de revisão, com um comentário que liga ao pull request |
| É fechada | Passa para concluído, com o pull request |
| É descartada | Passa para o estado definido em **Ao descartar, mover o ticket para**, ou volta ao backlog |
| É guardada de novo (restaurada, ou com a entrega retirada) | Volta ao backlog |

Um Intent ainda em definição nunca é enviado ao Jira, e uma Spec parada continua em curso. O Specrails também consulta o Jira para obter as alterações feitas no quadro, por isso aparecem dentro do intervalo de consulta e não de imediato.

Para gerir a ligação, abra **Plugins**, escolha **Gerir** no cartão do Jira e escolha o projeto. Aí encontra **Sincronizar agora**, o interruptor **Sincronização ativada**, a lista **Atualizações Jira pendentes** com **Tentar novamente** e **Desligar**. Desligar para a sincronização e mantém as Specs no seu quadro.

## Quando uma atualização falha

O Specrails repete cada atualização, e uma que continue a falhar aparece nas suas [Pendências](../getting-started/7-the-inbox.md) como **Falha na sincronização com o Jira** em vez de se perder. Verifique se o Jira permite essa mudança de estado e prima **Tentar novamente**. Se houver atualizações que não saem de **Atualizações Jira pendentes**, o seu token pode ter expirado: prima **Desligar** e volte a ligar o projeto com um token novo.
