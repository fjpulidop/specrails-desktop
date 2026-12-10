# Construir um loop personalizado reutilizável {#loop-builder}

Um loop é o processo que um rail segue: um conjunto de passos ligados que se repete até o trabalho estar feito. **Loops** reúne os que vêm com a app, os que cria e uma galeria de modelos. São partilhados por todos os seus projetos.

## Partir de um que já existe

- **Integrados.** O **Implement** e o **Corrigir CI da PR** vêm com a app, e o **Testar em dispositivo móvel** com o plugin de testes móveis. Pode editá-los: depois de publicar, a sua versão é usada em todo o lado. **Restaurar original** volta ao que veio com a app e **Duplicar** cria uma cópia separada. Não se podem apagar.
- **Modelos.** Clique em **Usar modelo** para obter uma cópia, ajuste-a e publique-a. Por exemplo, o **Freestyle** entrega a spec ao modelo com total liberdade, o **SDD Quick (OpenSpec)** segue um processo curto que começa pela spec e a **Varredura de drift** compara as suas specs com o código sem alterar nada. Os modelos marcados **Requer spec** correm num rail; os **Autónoma** correm a partir de **Loops**.
- **Do zero.** Clique em **Novo loop**.

## Construí-lo

Arraste passos da lista à esquerda e ligue-os. Selecione um passo para o configurar. Os principais tipos são:

- **IA**: um prompt ou um papel de agente que faz o trabalho.
- **Verificar** e **Shell**: executam as suas verificações ou um comando.
- **Decisão** e **Condição**: escolhem para onde ir a seguir. É assim que um loop se repete.
- **Aprovação** e **Pergunta**: esperam por si.
- **Fim**: termina com êxito ou com falha.

O caminho que as setas desenham é a ordem dos passos. **Organizar** arruma a área de desenho. Um painel lista os problemas a corrigir e **Pré-visualizar** mostra o que cada passo vai enviar, sem executar nada.

Um bom loop verifica o seu próprio trabalho: depois de cada alteração, executa uma verificação e, se falhar, devolve a falha para ser corrigida. Dê a cada papel apenas o acesso de que precisa.

## Agentes, modelos e esforço

Selecione um passo de agente para escolher o seu fornecedor, modelo e esforço de raciocínio, ou deixe-os vazios para usar os da missão ou do rail. Os passos com o mesmo papel num loop partilham estas definições.

## Definir limites

Abra **Definições avançadas ▸ Limites de execução**, para que um loop nunca corra para sempre:

| Limite | O que faz |
| --- | --- |
| **Iterações máximas** | Quantas vezes pode dar a volta |
| **Tempo limite (min)** | Quanto pode demorar a execução inteira. 0 significa sem limite de tempo |
| **Custo máx ($)** | Pára antes do passo seguinte quando a execução já custou este valor. Pode ultrapassá-lo por um passo |

## Publicar e executar

Um loop é um **Rascunho** até premir **Publicar**. Enquanto edita um loop publicado, os rails continuam a usar a última versão publicada. Não pode alterar nem apagar um loop enquanto ele estiver a correr.

Os loops publicados que precisam de uma spec aparecem no seletor de loops do rail. Os outros começam com **Executar**, onde escolhe o projeto, o fornecedor e o modelo e, opcionalmente, **Pausar e perguntar em (USD)**, um valor a partir do qual a execução lhe pergunta se quer continuar.

Num projeto com vários repositórios, escolha o repositório de cada comando.

Use **Exportar** e **Importar** para levar loops de um computador para outro.

## Converter loops mais antigos

Os loops feitos com o motor anterior podem já não arrancar. Se um rail o disser, abra o loop em **Loops** e escolha **Converter para Core**. Guarda um rascunho; reveja-o e publique-o. O original ainda se pode exportar.

A **Verificação da migração para o Core** aparece enquanto tiver loops mais antigos. Prima **Verificar** para ver quais precisam de atenção. Não altera nada.
