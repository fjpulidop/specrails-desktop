# Instalar e ligar o fornecedor

Instale o Specrails, verifique os pré-requisitos e inicie sessão no fornecedor que vai usar antes de pedir a um agente que trabalhe.

## Escolher a aplicação

Descarregue um instalador para o seu computador na [página de transferências](https://specrails.dev/download), que lista os instaladores publicados nos [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). As versões nativas são para macOS em Apple Silicon (`.dmg`) e Windows em x64 ou ARM64 (`.exe`). A app nativa inclui o Node.js, o npm e o Git de que precisa, por isso um computador acabado de instalar normalmente não precisa de mais nada do Specrails.

A distribuição npm serve o Specrails num browser e precisa do Node.js 20.19+, do Git e da CLI de um fornecedor com sessão iniciada:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Abra `http://127.0.0.1:4200`. Isto não instala a app nativa nem ativa as janelas de missão separadas. Evite executar as duas distribuições na mesma porta.

Seja qual for a escolha, o Desktop é o único software Specrails que instala. O Specrails Core, o seu motor, vem com ele.

## Concluir a configuração

Instale e inicie sessão em pelo menos um fornecedor suportado, com a respetiva CLI: Claude Code, Codex, Gemini ou Kimi. Também pode ligar um [motor local](../integrations/1-ai-providers.md) em vez disso. O Specrails deteta as CLIs instaladas; se faltar uma ferramenta necessária, **Mais informações** mostra os comandos de instalação para o seu sistema operativo e pode verificar de novo sem reiniciar.

Não é preciso criar nenhuma conta. O Specrails abre na Missão e uma breve visita guiada mostra-lhe a app com pequenos cartões. O primeiro cartão deixa-o escolher o idioma e um aspeto claro ou escuro; **Saltar** termina-a a qualquer momento.

Se os seus projetos já estão num perfil na nuvem noutro computador, [adicione este ao perfil](../cloud/1-profiles.md#second-computer).

Se vem do Claude Code ou do Codex, começa da mesma forma: um chat com o seu repositório. O Quadro, as Specs e os rails aparecem quando passam a ser úteis, cada um com uma nota de uma linha da primeira vez que o encontra. Veja o [glossário](8-glossary.md), ou escolha **Mostrar tudo** no fundo da barra lateral para os ver já.

Se a configuração indicar um runtime em falta ou uma atualização pendente, resolva-o no Desktop antes de construir o que quer que seja. **Definições ▸ Atualizações ▸ Specrails Core** mostra a versão do Core em uso e oferece **Concluir atualização** depois de uma atualização interrompida; não tente instalar o Core à mão. Guarde o erro indicado: uma vista vazia não prova que os seus projetos foram apagados.

A seguir: [experimente o projeto de exemplo](3-try-the-sample-project.md) ou [adicione o seu projeto](4-adding-your-first-project.md).
