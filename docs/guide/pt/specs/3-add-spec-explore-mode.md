# Dar forma a uma spec no Explore

O Explore é uma conversa com a IA ao lado de um rascunho da spec. Use-o quando precisa de investigar ou decidir algo antes de construir.

## Começar a conversa

1. Clique em **Nova spec** e escolha **Explore**.
2. Descreva a ideia, por mais vaga que seja. **A partir de um website** abre uma página web e deixa-o capturar parte dela.
3. Prima **Continuar**.

Peça à IA que veja como as coisas funcionam hoje e que compare opções. Responda às perguntas que mudam o desenho.

## Escolher quanto a IA vê {#context-scope}

Antes de continuar, abra a linha **Contexto:** e mova o seletor:

| Nível | O que a IA pode ler |
| --- | --- |
| **Mínimo** | Só a sua mensagem. O mais rápido e barato |
| **Leve** | Também as suas specs |
| **Padrão** | Também as specs OpenSpec do projeto |
| **Rico** | Também o código do projeto |
| **Máx** | Igual ao Rico e acrescenta uma [Contract Layer](4-drafts-and-contract-layer.md) quando guarda |
| **Desktop** | Igual ao Máx, mais os servidores MCP do projeto e os que aprovou |

Cada passo custa mais; a linha mostra uma estimativa quando existe. O **Ajuste fino** liga ou desliga cada opção à mão. Alguns motores não suportam todas.

## Editar o rascunho

O rascunho à direita muda à medida que conversa e pode editá-lo diretamente: título, prioridade, repositórios, etiquetas, descrição, critérios de aceitação e **Fora do âmbito**.

Leia-o antes de guardar. Poder ler um repositório não significa que a spec o possa alterar: só contam os repositórios selecionados no rascunho.

## Guardá-la

- **Criar Spec** adiciona-a ao backlog, ou **Atualizar Spec** se estava a editar uma existente.
- **Rever** mostra primeiro o que vai mudar.
- **Guardar como rascunho** guarda a conversa como uma spec em rascunho. Abra-a mais tarde com **Continuar a editar**.
- Minimizar mantém a conversa à mão sem guardar uma spec.

Quando estiver pronta, ponha-a num [rail](../pipeline/1-rails-and-jobs.md).
