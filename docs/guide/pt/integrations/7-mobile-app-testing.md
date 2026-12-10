# Testar apps móveis

Com o plugin Tapflow, o Specrails compila a sua app iOS ou Android, abre-a num simulador numa janela e deixa-o a si ou ao agente experimentá-la. Nada é publicado nem integrado.

## O que precisa

**Um Mac com Apple Silicon.** O Tapflow não funciona no Windows, no Linux nem em Macs Intel, nem para iOS nem para Android. Nesses computadores, o seu cartão em Plugins diz **não disponível**.

| Para testar em | Também precisa de |
| --- | --- |
| **Simulador iOS** | Xcode 26 ou 27 |
| **Emulador Android** | O SDK do Android; a configuração pode instalá-lo por si |

Funciona com apps nativas iOS e Android, Flutter, React Native e Expo. As apps correm em simuladores e emuladores, não num telemóvel físico.

## Configurar

1. Abra **Plugins** na barra lateral esquerda e escolha **Instalar** no cartão do **Tapflow**.
2. Prima **Instalar**. A configuração corre num terminal ali mesmo. Responda às perguntas: pode pedir a palavra-passe do seu Mac, instalar o SDK do Android ou abrir as Definições do Sistema.
3. Quando terminar, ligue o Tapflow com o respetivo interruptor.

Ligue-o só enquanto testa. **Configurar iOS e Android** volta a executar a configuração.

## Executar a app

Há três formas:

- **Depois de uma entrega.** A missão mostra um cartão **Testar em dispositivo móvel**. Prima **Testar no dispositivo** ou escolha **iOS**, **Android** ou **Ambas**. **Agora não** oculta-o.
- **A qualquer momento.** Abra **Loops**, encontre **Testar em dispositivo móvel** e prima **Executar num dispositivo…**. Escolha o projeto, o que testar (**Código atual**, **Uma entrega em revisão** ou **Um branch**), a plataforma e, se quiser, o dispositivo. Prima **Executar no dispositivo**.
- **Peça ao agente.** Numa missão, diga «executa a app no iPhone». Enquanto constrói num [Intent](../missions/6-intent-mode.md), ele executa o código desse Intent.

Quando a app está pronta, o respetivo dispositivo abre numa janela. Use o rato como se fosse o dedo. **Abrir**, no cartão, traz a janela de volta. Cerca de um minuto depois de a fechar, o dispositivo desliga-se para libertar memória.

## Ver as alterações em direto

Depois de uma missão lançar a app, o cartão mostra como as suas edições lá chegam:

| A sua app | O que acontece |
| --- | --- |
| **React Native, Expo** | **Fast Refresh**: os ficheiros guardados aplicam-se sozinhos |
| **Flutter** | **Hot reload**: os ficheiros guardados aplicam-se sozinhos. **Hot restart** reinicia o código da app |
| **iOS ou Android nativo** | Prima **Recompilar** para compilar e abrir de novo no mesmo dispositivo |

## Ver por dentro da app

O cartão de uma app em execução também tem:

- **Logs da app**: o que a app escreve enquanto corre, e os seus crashes.
- **Controlos do dispositivo**: mudar a localização, abrir uma ligação, enviar um push, definir permissões, alternar entre claro e escuro, e mais. Alguns são só de uma plataforma, e a app diz-o.
- **Depurar**: o CPU e a memória da app. No iOS, também os pedidos de rede.

## Executar os testes

**Executar testes**, no cartão, executa os testes que o seu projeto já tem e os respetivos linters. Se algo falhar, vê qual teste e onde.

O agente também pode guardar **flows da app**: pequenos scripts que percorrem a app com toques e verificam o resultado. Peça-lhe um, por exemplo «guarda um flow que inicia sessão e abre o carrinho». Quando há um flow, **Flows**, junto à caixa de mensagem, executa um ou **Executar todos**.

## Se algo correr mal

- **O Tapflow está desligado.** Ligue-o em **Plugins ▸ Tapflow**.
- **A assinatura Android não está configurada neste Mac.** A compilação precisa de um ficheiro de assinatura que não está no seu Mac. Escolha **Configurar a assinatura** ou **Assinar com uma chave temporária** para experimentar a app mesmo assim.
- **Uma app no dispositivo está a impedir.** Já está instalada uma app com outra assinatura. Prima o botão **Desinstalar**; os dados dessa app no emulador perdem-se.
- **O dispositivo está bloqueado.** Desbloqueie-o, introduza o PIN e prima **Executar novamente**.
- **A compilação falha.** **Abrir log** mostra cada passo.
