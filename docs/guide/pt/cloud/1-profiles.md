# Perfis na nuvem {#cloud-profiles}

Um perfil na nuvem mantém em dia, em todos os seus computadores, os projetos que escolher, e permite-lhe acompanhá-los a partir do telemóvel. É opcional: sem ele, o Specrails não precisa de nenhuma conta e os seus projetos ficam neste computador.

## Escolher que projetos vê

O menu à esquerda da barra de título mostra-os por perfil:

- **Local**: os projetos que só estão neste computador.
- **Os seus perfis na nuvem**, pelo nome. Cada um junta projetos que andam juntos, como os do trabalho, os de casa ou os de um cliente.
- **Todos**: todos os projetos ao mesmo tempo.

Por baixo de cada perfil vê como está: **Em dia**, **A atualizar**, **Sem ligação** ou **Precisa da sua atenção**.

## O que vai para a nuvem e o que não vai {#what-travels}

O Specrails Cloud guarda uma cópia do que está nos seus perfis. É cifrada no seu computador antes de sair, e só a podem ler os computadores e telemóveis que deixar entrar. O servidor não pode.

O que vai, de cada projeto que põe num perfil:

- O nome e o endereço dos seus repositórios, para que outro computador o possa abrir.
- As suas Specs e cadeias, com o histórico e o ponto em que está cada construção.
- As suas missões, com tudo o que nelas se disse, o tempo e o gasto de cada uma.
- As suas definições, regras e instruções. Tudo vai tal como está escrito, incluindo os comandos de verificação e as mensagens: não ponha aí segredos.
- O que cada computador gasta nele, somado por dia.

As suas preferências da app também vão, como o tema, o idioma e os limites de gasto.

O que não vai:

- **O seu código.** Vive no seu repositório e passa de um computador para outro com o Git, como sempre. O que uma missão cita dele vai com as mensagens.
- **As suas chaves e sessões** do Claude, do Codex e dos outros fornecedores, nem os valores das variáveis de ambiente. Das variáveis só vão os nomes.
- **Os ficheiros anexados.** Dos de uma missão, os outros computadores veem os nomes; dos de uma Spec, nada. O telemóvel pode pedir as imagens de uma missão: o computador que as tem envia-as cifradas, e são apagadas da nuvem quando chegam ou, no máximo, numa hora.
- **O que mostram as suas verificações e provas.** Os outros computadores veem se passaram.
- **Os projetos de Local**, nem as missões sem projeto.

## Começar

1. Abra **Definições ▸ Perfis** e escolha **Entrar com o GitHub**. O navegador abre-se para terminar. O GitHub só diz ao Specrails quem você é: não lhe dá acesso aos seus repositórios.
2. Escolha **Novo perfil…** e dê-lhe um nome.
3. No perfil novo, escolha **Mover um projeto para aqui…**. A janela diz o que vai e o que fica. **Mover para o perfil** coloca-o lá.
4. Crie o seu código de recuperação, como explica a secção seguinte.

O Specrails Cloud ainda não está aberto a todos: por agora, só podem entrar as contas do GitHub com convite. Se a sua não o tiver, o Specrails diz-lho e continua a trabalhar neste computador como antes.

## Guardar um código de recuperação {#recovery-code}

Em **Definições ▸ Perfis**, em **Código de recuperação**, escolha **Criar um código**. Guarde-o onde guarda as suas palavras-passe e depois escolha **Já o guardei**: a partir daí não volta a ser mostrado.

O código abre os seus perfis num computador novo se perder todos os outros. Sem ele, e se não lhe restar nenhum dos seus computadores, ninguém os pode abrir aí, nem nós.

## Adicionar outro computador {#second-computer}

1. No computador novo, abra **Definições ▸ Perfis** e entre com a mesma conta do GitHub. Mostra-lhe umas letras.
2. Num computador que já tenha os seus perfis, abra **Definições ▸ Perfis**. Em **Um computador quer entrar** também há umas letras.
3. Compare-as. Se forem as mesmas, escolha **São as mesmas** no computador novo e depois **São as mesmas: deixar entrar** no outro. Se não forem, não continue: alguém pode estar no meio.

Se já não tem outro computador, escolha **Usar o código de recuperação** no novo e escreva o seu código.

O computador novo já tem os seus perfis: pode lê-los todos, e alterá-los. A página seguinte explica como [abrir nele os respetivos projetos](2-several-computers.md).

## Bom saber

- **Nada é construído na nuvem.** Os seus agentes continuam a trabalhar nos seus computadores, com os seus próprios fornecedores. Um computador desligado, em suspensão ou com o Specrails fechado não constrói nada.
- **As suas pastas ficam onde estão.** Mover um projeto para um perfil não move nenhum ficheiro do seu código.
- **Um perfil é só seu.** Junta os seus próprios computadores e telemóveis. Não partilha um projeto com outras pessoas: isso continua a fazer-se com o Git.
- **O espaço é limitado**: 20 perfis, 20 computadores e 5 telemóveis, com 50 MB em cada perfil e 100 MB no total. Se as missões de um projeto não couberem todas, aquelas em que nada se diz há mais tempo ficam no computador onde estão, e o Specrails diz-lho.
