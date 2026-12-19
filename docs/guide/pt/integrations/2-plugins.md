# Adicionar plugins {#plugins}

Os plugins ligam o Specrails a outras ferramentas. Abra **Plugins** na barra lateral esquerda para ver os que tem e os que pode adicionar. Todos vêm com a app.

## O catálogo

| Plugin | Âmbito | O que faz |
| --- | --- | --- |
| **Headroom AI** | Todo o Specrails | Envia os pedidos do Claude e do Codex por um proxy local que poupa tokens |
| **Tapflow** | Todo o Specrails | Executa simuladores de iPhone e emuladores Android, para que os agentes possam testar as apps móveis que constroem |
| **Jira** | Um projeto | Mantém as Specs de um projeto sincronizadas com um [quadro Jira](3-jira-integration.md) |
| **Serena** | Um projeto | Ajuda o agente a orientar-se no código por símbolos e referências, não só por texto |

Um plugin **Global** aplica-se em todo o lado. Um plugin de **Projeto** só afeta os projetos em que o configurar.

Cada cartão tem um botão: **Instalar**, **Gerir** depois de instalado, ou **Rever** quando algo precisa da sua atenção.

## Headroom AI

Prima **Instalar** no cartão. Depois abra **Gerir** e ative-o para o Codex, o Claude ou ambos; nada passa por ele até o fazer. O painel mostra os tokens poupados na entrada e na saída. **Desativar todas as rotas** desliga-o e **Desinstalar Headroom** remove-o. Se já tinha o Headroom instalado por si, **Desassociar Headroom** deixa de o usar e não mexe na sua cópia.

## Tapflow

O Tapflow transmite o iOS Simulator e os emuladores Android para dentro do Specrails. Com ele ativo, um agente que constrói uma Spec pode executar num dispositivo a app que constrói e os seus próprios testes. **Instalar** executa a configuração do Tapflow, que pode pedir a sua palavra-passe e instalar o Android SDK. Depois, **Ativar Tapflow** enquanto testa e **Desativar Tapflow** no fim; os dispositivos arrancam quando são precisos. Requer macOS em Apple Silicon.

## Serena

1. Prima **Instalar** no cartão e escolha o projeto. Precisa do Claude ou do Codex nesse projeto.
2. Escolha o **Fornecedor de IA** e confira os **Ficheiros** (o que vai mudar no projeto) e os **Pré-requisitos**. O Serena precisa do `uv`.
3. Prima **Instalar**.

Os agentes podem usá-lo no turno de missão seguinte. Se estiver instalado mas não funcionar, o agente continua sem ele.

A linha **Estado** diz como está o Serena nesse projeto: *instalado*, *desativado* (instalado, mas desligado), *degradado* (instalado, mas a não funcionar), *órfão* (restos de uma instalação interrompida) ou *não instalado*. Para o desligar ou desinstalar, peça ao agente numa missão desse projeto.

## Jira

Prima **Instalar** no cartão, escolha o projeto e siga os passos. Cada projeto liga-se ao seu próprio quadro. Veja o [Jira](3-jira-integration.md).
