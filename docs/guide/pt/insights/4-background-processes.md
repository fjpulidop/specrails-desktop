# Processos em segundo plano

Quando um agente inicia algo que fica a correr, como o servidor da sua app, o Specrails acompanha-o: pode ler a saída, abrir a app e pará-lo.

## Ver o que está a correr

Clique em **Processos**, ao lado da caixa de mensagem de uma missão. Lista o que está a correr agora e o que já correu. Clique num processo para ver os logs; pode pesquisá-los, pausar a vista e copiar ou descarregar o que está a ver.

Se o processo serve a sua app, **Endereços da app** tem a ligação para este computador e, quando o agente a expôs, a de **A sua rede**, para a poder abrir no telemóvel.

A cópia de cada Spec tem o seu próprio bloco de portas, para que duas Specs construídas ao mesmo tempo possam cada uma correr a sua app sem colidirem. Veja [cópias de trabalho e portas](../building/5-checkouts-and-ports.md#ports).

O Specrails guarda o histórico até 30 dias, e não sem limite: a saída mais antiga sai primeiro. Apagar uma missão ou um projeto apaga também o respetivo histórico.

## Parar um processo

Prima **Parar processo**. Se falhar, tente de novo. Quando uma Spec é fechada ou descartada, os processos que a sua construção deixou a correr são parados.

**Desligado** significa que o Specrails reiniciou e já não vigia esse processo. Pode continuar a correr, por isso verifique-o você; o Specrails não o para por si.

## Ver o que a app está a usar

Enquanto há trabalho a correr, a barra de estado mostra **Recursos da app**. Clique para ver o CPU e a memória de tudo o que o Specrails iniciou.

## Manter o computador ativo

Um computador em suspensão para os agentes. Na app de desktop, ative **Manter o computador ativo** em **Recursos da app** ou encontre-o na paleta de comandos (**Cmd+K**, ou **Ctrl+K** no Windows e no Linux). O ecrã ainda se pode desligar. Uma chávena na barra de estado indica que está ativo; clique nela para voltar a permitir a suspensão.
