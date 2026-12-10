# Compreender os papéis dos agentes {#agents}

Quando um rail executa o Implement, o trabalho é dividido entre agentes especializados. Cada um tem uma só função, por isso vê onde uma alteração foi planeada, feita e verificada.

## Quem faz o quê

| Papel | O que faz |
| --- | --- |
| **Arquiteto** (`sr-architect`) | Lê a spec e o seu código e planeia a alteração |
| **Programador** (`sr-developer`) | Escreve o código e os testes |
| **Revisor** (`sr-reviewer`) | Verifica o resultado face à spec e pode devolvê-lo |

O agente com quem fala numa missão é outro. Esse explora, cria specs e lança execuções; estes três trabalham dentro de uma execução.

Todos os papéis recebem primeiro o [intent](../missions/6-intent-mode.md) da spec: porque se quer a alteração e o que deve alcançar.

## Abrir a página Agentes

A página Agentes pertence a um projeto e não tem um botão próprio:

1. Mude para **Quadro** e escolha o projeto.
2. Prima **Cmd+4** (**Ctrl+4** no Windows e no Linux).

Tem três separadores:

- **Perfis**: guarde os modelos que cada papel usa. Veja os [perfis](2-profiles-and-the-balanced-default.md).
- **Utilização**: como correram os jobs de cada perfil.
- **Catálogo**: leia os três papéis e acrescente [agentes personalizados](4-custom-agents-catalog.md).

Não precisa desta página para trabalhar com o Specrails. Os papéis já vêm na app e não precisam de configuração.

## Verifique o resultado, não o rótulo

O nome de um papel não prova que o trabalho ficou bem feito. Abra o [job](../pipeline/2-the-job-detail-view.md) para ver cada passo, as verificações que correram e o que o revisor encontrou.
