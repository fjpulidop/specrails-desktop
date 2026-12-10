# Manter o Jira associado ao projeto

A integração com o Jira liga as specs de um projeto às issues de um projeto Jira e mantém os seus estados sincronizados à medida que o trabalho corre. Um projeto com vários repositórios continua a ter uma só ligação ao Jira.

## Configurar o mapeamento

Abra **Plugins**, escolha **Instalar** no cartão do Jira (**Gerir** se outro projeto já o usar) e escolha o projeto. O assistente tem quatro passos: ligar a sua conta (o URL do Jira mais o e-mail da conta e um token de API no Jira Cloud, ou um token de acesso pessoal no Jira Data Center), escolher o projeto Jira, mapear os estados (opcional; caso contrário são associados por categoria) e **Ligar**. O token é guardado cifrado no seu computador.

Verifique as specs importadas antes de lançar trabalho. Não copie um ticket do Jira só para alterar outro repositório: uma spec pode visar vários. Um projeto sincroniza com um projeto Jira; projetos diferentes podem usar projetos Jira diferentes.

## Acompanhar a sincronização

Lançar um rail passa a issue associada para em curso. Uma execução bem-sucedida passa-a para o seu estado de revisão e só chega a concluída quando o pull request da entrega é integrado ou quando aceita o resultado local; uma execução falhada volta a por fazer, com um comentário que inclui o resultado, o id da execução, o custo e a duração. O Specrails consulta o Jira para obter as alterações feitas no quadro, por isso aparecem dentro do intervalo de consulta e não de imediato. Uma spec criada num [Intent](../missions/6-intent-mode.md) só chega ao Jira quando a sua entrega chega à revisão.

As specs que vêm do Jira mostram a respetiva chave no cartão, com **Abrir no Jira**. Para gerir a ligação, abra **Plugins**, escolha **Gerir** no cartão do Jira e escolha o projeto. Aí encontra **Sincronizar agora**, o interruptor **Sincronização ativada**, a lista **Atualizações Jira pendentes** com **Tentar de novo** e **Desligar**. Desligar pára a sincronização e mantém as specs no seu quadro.

Descartar uma spec normalmente apaga-a. Para mover o respetivo ticket do Jira para um estado, escolha um em **Ao descartar, mover o ticket para**.

## Quando uma atualização falha

Uma execução terminada não prova que o Jira aceitou a alteração. O Specrails repete cada atualização e uma que continue a falhar aparece nas suas pendências em vez de se perder. Verifique se o Jira permite essa mudança de estado e prima **Tentar de novo**. Se aparecer **Jira desligado**, o seu token expirou: prima **Voltar a ligar**.
