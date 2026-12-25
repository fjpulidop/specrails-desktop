# Regras e limites

Uma Spec construída sozinha é a Spec mais as suas regras, e nada mais. O agente decide tudo o resto sozinho; se continuar significasse quebrar uma regra, para e diz qual. Só você altera as regras: o agente que constrói a Spec não pode.

## As regras de um rail

| Regra | O que significa | Por omissão |
| --- | --- | --- |
| **Limite** | O máximo de tempo que o agente pode trabalhar e o máximo que pode gastar nesta Spec. O tempo à espera de um limite de utilização ou da rede não conta | Quatro horas de trabalho, sem limite de gasto |
| **A máquina** | Sem sudo, sem configuração do sistema, sem transferências às cegas, sem credenciais. Só instala ferramentas para o utilizador atual | Estrita |
| **Não baixar a fasquia** | Nunca passa à custa de apagar ou desativar testes, nem de baixar um limiar. Um teste errado é corrigido, e o agente di-lo | Ativa |
| **O que só uma pessoa tem** | Chaves, contas, pagamentos, permissões de terceiros. Para e diz do que precisa | Para |
| **Sem progresso** | A mesma falha uma e outra vez: primeiro um aviso para mudar de abordagem, depois para | Um aviso à terceira repetição, uma paragem à sexta |
| **Falha do Specrails** | Quando é o próprio Specrails a falhar, tenta de novo e depois para. Nunca o contorna | Uma nova tentativa |

As mesmas regras valem em direto, exceto que, em direto, não há limite de tempo nem de gasto a menos que defina um.

## Alterá-las para uma Spec

Qualquer regra pode ser alterada para uma Spec: antes de ir para um rail (**Limites…** no Intent, **Deixá-lo construir sozinho…** numa Spec guardada), com **Relançar com mais margem…**, ou com **Alterar as regras**. Alguns exemplos:

- **Limite**: mais, menos, ou nenhum.
- **A máquina**: **Permitido só para esta Spec**, uma linha por cada instalação ou acesso de que precisa. Permita algo concreto em vez de relaxar a regra toda: o computador é seu e ninguém está a ver.
- **Não baixar a fasquia**: desativada, para uma Spec que remove uma funcionalidade e os seus testes.
- **O que só uma pessoa tem**: **Entregue de antemão**, uma linha por cada coisa de que vai precisar e onde a encontrar.
- **Sem progresso**: altere **Avisar às** e **Parar às**, ou desative-a.
- **Falha do Specrails**: mais **Novas tentativas**.

Cada alteração fica escrita na Spec, marcada como **alterada para esta Spec**, e aparece no seu pull request.

## As predefinições do projeto

Cada Spec nova começa com as regras do projeto. Altere-as em **Definições do projeto ▸ Regras ▸ Regras de um rail**, ou marque **Usar também estas regras nas próximas Specs deste projeto** quando lançar uma. **Voltar às do Specrails** repõe as predefinições.

## Limites de gastos

O limite da Spec é só para essa Spec. Os [limites de gastos](../insights/1-spend-and-limits.md#daily-budget) diários, semanais e mensais, do projeto e da app inteira, aplicam-se por cima dele. Enquanto um estiver esgotado:

- Os rails aguardam (**A aguardar que um limite de gastos seja reposto ou aumentado**) e continuam sozinhos quando é reposto ou quando o aumenta.
- Lançar uma Spec sozinha é recusado.
- A construção em direto continua: você está presente.

## As proteções que nunca mudam

Algumas coisas não são regras, mas a forma como o Specrails é feito, em direto ou sozinho: enquanto define, o agente não pode alterar nada; só constrói no seu próprio checkout; não pode guardar uma Spec, alterar as suas regras, dar um critério por cumprido sem uma prova que passe, nem aprovar a sua própria revisão; e só o Specrails faz commits, faz push e abre o pull request. Veja também a [política de segurança dos agentes](6-agent-safety-policy.md).
