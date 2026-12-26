# Cópias de trabalho e portas

Uma Spec é construída na sua própria cópia de trabalho: um worktree Git por cada repositório que altera, todos no mesmo branch, guardados fora da pasta do seu projeto. A sua pasta e o seu branch ficam intactos, por isso várias Specs podem ser construídas ao mesmo tempo.

## Branches

Cada cópia parte do branch de integração do repositório (**Definições do projeto ▸ Branch**, ou o de cada repositório em **Geral**). Construir a Spec de novo, ou relançá-la, continua nas mesmas cópias. Uma [cadeia](4-chains.md) usa uma só cópia e um só branch para todas as suas Specs.

Num repositório onde ainda ninguém fez nenhum commit, não há de onde partir. O cartão di-lo antes de premir, com um botão que faz o primeiro. Se na pasta já houver ficheiros, esse commit deixa-os de fora: se o agente precisar deles, faça você o commit com eles.

O Specrails não deixa nenhum dos seus próprios ficheiros na cópia, e só o Specrails faz commits e push a partir dela.

## Portas {#ports}

Duas Specs construídas ao mesmo tempo tentariam usar a mesma porta ao arrancar um servidor ou executar testes end-to-end. Por isso a cópia de cada Spec recebe o seu próprio pequeno bloco de portas: cada processo iniciado nele recebe `PORT` (a menos que defina a sua) e `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` e `SPECRAILS_RUN_PORT_RANGE_END`. Faça com que o seu servidor de desenvolvimento e a configuração dos testes leiam `PORT` e não vão colidir. A vista de [processos em segundo plano](../insights/4-background-processes.md) mostra o que cada um serve.

## Quando uma Spec termina

Quando uma Spec é fechada ou descartada, os processos que a sua construção deixou a correr são parados. Um dia depois, as suas cópias são retiradas do disco. Nada se perde:

- O que ninguém pôs num commit é primeiro guardado à parte num branch próprio.
- O branch da Spec fica.
- Restaurar a Spec e construí-la de novo volta a montar as cópias onde estava o seu trabalho.

Uma cópia de que outra Spec ainda precisa, como a de uma cadeia que ainda não terminou, é mantida.
