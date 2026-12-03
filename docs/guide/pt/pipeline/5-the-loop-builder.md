# O Loop Builder {#loop-builder}

## Workflows Core

Com um motor Core compatível, um novo canvas apresenta as dezassete etapas do catálogo instalado. Clique ou arraste uma etapa e preencha o formulário. Os fornecedores e papéis pertencem ao projeto ativo. Ligue cada saída identificada a outra etapa ou a Fim; cada saída permite uma ligação.

Os formulários cobrem campos opcionais, objetos, listas e dicionários para IA, condições, verificação, shell, OpenSpec, aprovações, perguntas, pausas, mapas, uniões, componentes e implementação. As opções incluem limites de tokens e transições e concorrência. As visitas dentro de componentes também contam para o limite.

Crie um corpo reutilizável em **Componentes**, declare entradas e saídas e selecione-o numa etapa Componente ou Mapear. A navegação regressa ao canvas principal sem perder alterações. Um Fim local pode selecionar uma saída através de `exit`.

A publicação envia o rascunho ao Core e apresenta os erros nas etapas. O lançamento valida novamente a configuração do projeto. Atualize o Core se o motor estiver indisponível. Os loops antigos mantêm o editor e a execução anteriores; as secções seguintes descrevem-nos.

Um **rail executa um Loop**. O loop incorporado `Implement` cobre o caso do dia a dia — e a galeria acrescenta outros prontos, como `Freestyle` e `SDD Quick (OpenSpec)` — mas o **Loop Builder** permite-lhe desenhar os seus próprios — um editor visual, ao estilo do n8n, para automação que se repete até atingir um objetivo. Esta página explica o que é um loop, como construir um e como executá-lo num rail.

## Loops e rails — a relação

Um **loop** é a *receita* do trabalho; um **rail** é a *pista* que o executa sobre as suas specs.

```
   Loop Builder (barra lateral esq.)        Rails (direita)
   ───────────────────────────             ─────────────
   Implement   (embutido)                  Rail 1
   Freestyle   (da galeria)    escolha ►      Loop: Verify-until-green
   Verify-until-green (seu)                     ▶ Play
```

- Os loops vivem na secção **Loops** (barra lateral esquerda, ao lado dos seus projetos) — são **globais**, partilhados por todos os projetos.
- Um rail **escolhe um loop** no cabeçalho (o seletor de Loop) e executa-o quando carrega em Play.

Ou seja: construa um loop uma vez e depois escolha-o em qualquer rail, em qualquer projeto.

## Abrir o builder

Clique em **Loops** na barra lateral esquerda para ver a biblioteca: o loop incorporado `Implement` mais os seus próprios, e a galeria de **Modelos** logo abaixo. Abra um para o ver, ou clique em **New loop** para começar a partir de um ecrã em branco.

Os loops incorporados são loops reais e editáveis. Abra um com **Edit** e altere-o como qualquer outro loop: ao guardar, passa a rascunho, e **Publish** aplica a sua versão em **todos os rails, lançamentos pelo chat do agente e lançamentos pelo Companion que usam esse incorporado**. Enquanto a sua edição for um rascunho, os rails continuam a executar a última versão publicada, por isso nada se estraga a meio da edição. **Restaurar original** (no cartão ou no builder) repõe a versão predefinida do incorporado; os incorporados não podem ser eliminados. Prefere uma cópia separada? Use **Duplicate** — isso cria um loop comum e deixa o incorporado intacto.

### Começar pela galeria

A galeria de **Modelos** reúne loops prontos que adiciona de propósito — a app nunca os coloca num rail por iniciativa própria. Dois deles já foram incorporados: **Freestyle** (entrega a spec ao modelo com total liberdade e depois verifica e refina até tudo passar) e **SDD Quick (OpenSpec)** (prepara os artefactos, aplica e testa, valida pela CLI e por fim arquiva). Clique em **Usar modelo** para criar uma cópia em Rascunho, ajuste-a se quiser, **Publique**-a e ela aparece em *Loops personalizados* no seletor de Loop de todos os rails. O Freestyle precisa de um fornecedor com suporte para Freestyle (todos os fornecedores CLI e motores locais).

Se um rail ainda estava configurado com o antigo Freestyle ou SDD Quick incorporado, volta agora a `Implement`. Um incorporado que tivesse editado antes desta mudança é mantido como um loop comum na sua biblioteca, com as suas edições intactas.

## De que é feito um loop

Um loop é um grafo de **nós** ligados por **arestas** (as setas). Cada nó é um passo:

| Nó | O que faz |
|------|--------------|
| **Start** | Onde a execução começa. Exatamente um por loop. |
| **AI Step** | Executa um turno de IA — um prompt que escreve, ou um *comando mágico* como `{{cmd:implement}}`, `{{cmd:verify}}`, `{{cmd:fix}}`. É aqui que o trabalho a sério acontece. |
| **Shell** | Executa um comando de shell (ex.: `npm test`) e captura a sua saída para passos posteriores. |
| **Loop Decider** | O cérebro de um loop. Em cada passagem lê um **objetivo** que escreve e decide **continue** (voltar e tentar de novo) ou **stop** (sair). É isto que faz funcionar o *verify → fix → verify até ficar verde*. |
| **End** | Um nó terminal. Marca a execução como sucesso ou falha. |

As arestas ligam os passos por ordem. O **Loop Decider** tem duas saídas etiquetadas — **continue** e **stop** — por isso liga o "ainda não terminei" de volta ao trabalho e o "terminei" a um End.

### Escrever o texto dos passos

Dentro de qualquer AI Step ou Decider pode referenciar:

- **Dados da spec** — `{{spec.title}}`, `{{spec.description}}`, `{{spec.ids}}` (os IDs dos tickets do rail). Preenchidos a partir da(s) spec(s) do rail em tempo de execução.
- **Comandos mágicos** — `{{cmd:implement}}` e os seus companheiros expandem-se para o comando de pipeline correspondente.
- **Constantes** — `{{const:NAME}}` vai buscar à **biblioteca de constantes** global (arraste-as da paleta). Os sentinelas incorporados, como os marcadores de PASS/FAIL da verificação, estão sempre disponíveis; pode adicionar os seus e reutilizá-los em todos os loops.

## Manter um loop limitado

Um loop que nunca parasse gastaria dinheiro para sempre, por isso cada execução tem três proteções (definidas na barra de ferramentas do builder):

| Proteção | O que faz |
|-------|--------------|
| **Max iterations** | Teto rígido de quantas vezes o Decider pode voltar atrás, independentemente do seu veredicto. |
| **Timeout (min)** | Limite de tempo real para toda a execução. |

## Construir com confiança

O builder ajuda-o a acertar um loop antes mesmo de ele ser executado:

- **Validação ao vivo** — os problemas (sem Start, um passo órfão, um prompt vazio, um Decider com ramos em falta) são assinalados no ecrã e num painel de problemas.
- **Pré-visualização de dry-run** — resolve o texto exato de cada passo (dados da spec, constantes e comandos, tudo expandido) **sem lançar nada**, para ver com precisão o que cada passo enviaria.
- **Auto-arrange** — organize o ecrã na vertical, na horizontal ou em grelha; a sua escolha é guardada por loop.
- **Copiar / colar** — `Cmd/Ctrl + C` / `V` para copiar passos dentro de um loop ou entre loops.
- **Importar / exportar** — guarde loops num ficheiro `.json` e volte a importá-los (os nomes duplicados são ignorados, o resto é importado).
- **Renomear passos** — dê a cada nó uma etiqueta personalizada para que o grafo fique legível.

## Publicar e executar

Um loop começa como **Draft**. Quando o grafo for válido, faça **Publish** — os loops publicados são os que aparecem no seletor de Loop de um rail. (Faça Unpublish para o tirar de circulação sem o apagar.)

Para executar um loop personalizado:

1. Abra um projeto e arraste uma spec para um rail.
2. No cabeçalho do rail, abra o **seletor de Loop** e escolha o seu loop publicado.
3. Carregue em **▶ Play**.

A execução é transmitida ao vivo na vista **Jobs** com as mesmas métricas e o mesmo acompanhamento de custos de qualquer job de rail — e o seu log ganha um **explorador de passos** dedicado: um mapa ao vivo do seu grafo com uma caixa recolhível por passo, a seguir o passo em execução à medida que o loop avança (ver [A vista de detalhe do job](the-job-detail-view)). No Claude, cada **Passo de IA** é também uma sessão ao vivo: envie-lhe mensagens pelo compositor do detalhe do job para o orientar a meio do passo (entre passos o compositor espera brevemente, e **Assentar este passo** faz o loop avançar com o que o passo produziu). Um loop que para por ter atingido o seu teto de iterações ou de custo é reportado com esse resultado, em vez de um simples sucesso.

> **Atenção enquanto um loop está em execução.** Não pode editar nem apagar um loop enquanto uma das suas execuções estiver a correr — pare primeiro a execução.

## Para onde ir agora

- [Rails e jobs](rails-and-jobs) — lançar rails e a fila de jobs.
- [A vista de detalhe do job](the-job-detail-view) — acompanhar uma execução ao vivo.
- [Escolher um motor por rail](picking-an-engine-per-rail) — é o rail (não o loop) que escolhe o fornecedor.

Quando a versão de Core selecionada disponibiliza limites por invocação, os blocos de prompt, função e decider oferecem `timeoutMs` e `idleTimeoutMs`. Use `0` para desativar esse temporizador da etapa ou remova o campo para herdar o valor predefinido. Os orçamentos do workflow completo e o cancelamento continuam ativos. Uma etapa de verificação que faz uma pergunta bloqueante espera pela sua resposta antes de aceitar um resultado bem-sucedido.

Quando um grafo antigo guardado é substituído pela primeira vez por blocos Core, o grafo original é preservado. A biblioteca passa a oferecer **Exportar grafo original**. A exportação tem um nome diferente para permitir a importação como rascunho separado, sem substituir o workflow atual. A conversão e as edições posteriores nunca publicam um loop automaticamente.

Use **Definir variáveis** para preservar o estado durante uma pausa: defina valores JSON tipados ou ajuste um contador inteiro existente. Esta peça não faz chamadas à IA. Todas as alterações são guardadas em conjunto; um contador inválido deixa todas as variáveis intactas. As variáveis de um componente mapeado permanecem locais a esse componente.

No Decider, **Continuar enquanto esta condição se verificar** protege o trabalho obrigatório pendente. Por exemplo, `$vars.failedPass == true` transforma uma proposta de paragem em continuação até o workflow limpar esse indicador. A decisão continua a ser executada e as repetições sem alterações continuam sujeitas ao limite de falta de progresso. As perguntas humanas continuam a aguardar uma resposta.

Para migrar um loop guardado do motor anterior, escolha **Converter para Core** na biblioteca. Selecione o repositório original quando um passo shell não tiver um âmbito explícito. A conversão valida o grafo e guarda um rascunho com uma cópia exportável do original. Reveja as ligações e publique explicitamente. Loops em execução não podem ser convertidos; alterações concorrentes são preservadas. Os passos de escrita exigem comandos reais de verificação e Quick SDD utiliza o OpenSpec incluído no Core. Atualize o Core se a conversão não estiver disponível.
