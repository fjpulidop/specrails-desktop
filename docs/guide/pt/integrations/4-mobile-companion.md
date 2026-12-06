# A companion móvel {#mobile-companion}

O Specrails Companion é a app para telemóvel e tablet do seu Specrails Desktop. Não é só uma janela para os seus rails: nela revê uma entrega e decide-a, responde ao que precisa de si, acompanha uma missão enquanto o agente escreve e lança o trabalho seguinte.

## Emparelhar o telemóvel

O emparelhamento usa dois códigos QR, sem nada para escrever:

1. No Desktop, abra **Definições ▸ Móvel**, ligue o acesso e escolha **Emparelhar companion web**. Aparece um código QR.
2. Na app Companion, escolha **Ligar ao Desktop** e leia-o.
3. O telemóvel mostra um segundo código QR: aponte-o à câmara do Mac; o Desktop confirma o emparelhamento.

Pode emparelhar o mesmo telemóvel com vários Desktop (o Mac do trabalho e o de casa, por exemplo). Na app, **Definições ▸ Desktops emparelhados** lista-os, e o título do Início alterna entre eles.

## O que pode fazer a partir do telemóvel

- **Hoje.** No topo do Início: o que precisa de si, o que está a correr, o que foi entregue hoje e o gasto de hoje. Abra-o para ver os limites de uso de cada fornecedor e os seus limites de orçamento, que pode definir aí.
- **Caixa de entrada.** Responda à pergunta de um agente, retome uma execução em pausa (mesmo acima do limite de custo), repita uma que falhou, crie um pull request em rascunho, aprove ou rejeite. Adie ou marque uma linha como feita: o Desktop e o MCP veem o mesmo. **Ver opções** lista tudo o que o Desktop oferece para uma linha e que o telemóvel pode executar.
- **Entregas.** Leia a revisão de uma entrega (o que mudou, como foi verificado, o que rever, a pré-visualização do merge, a CI e o diff de cada ficheiro) e decida: criar o pull request, integrar, pedir alterações com uma nota, corrigir a CI ou descartar. Um passo que não se pode anular mostra exatamente o que fará e espera pelo seu **Sim**.
- **Missões.** Todas as suas missões, de todos os projetos, com pesquisa e favoritas. Acompanhe a resposta enquanto o agente escreve, ponha uma mensagem em fila ou redirecione o trabalho em curso, anexe uma foto, uma captura ou um ficheiro, decida os cartões da missão (criar a spec, atribuí-la, construí-la no Intent ou num rail, corrigir a CI do PR), continue depois de um limite de uso e ponha em pausa ou passe o seu Intent. Mude o nome, arquive, mova para o lixo (com Anular) ou marque como favorita — as mesmas favoritas do Desktop.
- **Quadro e rails.** Crie specs (rápida, a explorar ou escrita), edite-as (título, descrição, uma foto) e mova-as; lance rails com a previsão de custo do Desktop e acompanhe os seus logs em direto. Uma execução que falhou explica porque parou.
- **Tablets.** Num ecrã largo, as Missões mostram a lista ao lado da conversa (e duas missões lado a lado), as Entregas mostram os ficheiros ao lado do diff aberto e o quadro pode mostrar uma coluna por estado. Com teclado, **⌘↵** envia, **Esc** volta atrás e **⌘1–3** muda de secção.

## Permissões

O telemóvel segue os mesmos interruptores que o MCP: **Definições ▸ MCP** decide o que pode fazer (escrever, gastar dinheiro, dar passos irreversíveis). Em **Definições ▸ Móvel**, cada dispositivo emparelhado pode ficar limitado a alguns projetos; as missões e as decisões precisam de todos os projetos.

## Longe do seu Wi-Fi

O telemóvel fala diretamente com o seu Mac — nada passa por um serviço na cloud. No mesmo Wi-Fi funciona sem mais. Fora de casa, coloque os dois dispositivos na mesma rede privada com uma VPN como o **Tailscale**: instale-o no Mac e no telemóvel, inicie sessão com a mesma conta, e o Companion chega ao seu Mac como se estivesse em casa.

Se o emparelhamento ou a ligação não funcionarem:

- Confirme que os dois dispositivos estão no mesmo Wi-Fi (ou na mesma rede Tailscale) e que a rede não isola os dispositivos entre si.
- Confirme que o Desktop está aberto e que **Definições ▸ Móvel** mostra o acesso ligado.
- Volte a abrir o ecrã de emparelhamento para obter um QR novo.

## Bom saber

- **Notificações locais.** Com a app aberta, o telemóvel avisa quando um rail ou loop termina e quando algo precisa de si. Fechada, não recebe notificações push: nada sai da sua rede.
- **Mantenha o ambiente de trabalho acordado.** O Companion fala com um Desktop em execução; se o seu Mac adormecer ou a app fechar, as atualizações em direto ficam em pausa até voltar.
