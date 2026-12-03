# Atualizações {#updates}

O Specrails mantém duas coisas atualizadas: a própria aplicação **Specrails Desktop** e a framework **specrails-core** usada pelos seus projetos. Ambas estão em **Definições ▸ Atualizações**.

## Canal de atualização

Escolha com que rapidez recebe novas versões:

- **Mais recente** (predefinição): cada versão assim que é publicada. Recebe as novidades e as correções primeiro.
- **Estável**: apenas versões que passaram pelo menos uma semana em Mais recente com CI verde e que depois foram promovidas pelos responsáveis pela manutenção. Escolha-o se a sua equipa prefere menos atualizações, bem testadas.

O canal aplica-se à aplicação e ao specrails-core. Se o specrails-core ainda não tiver versão estável, o Core segue Mais recente e o cartão do Core avisa.

No Estável, se ainda nenhuma versão tiver sido promovida, **Verificar atualizações** avisa em vez de oferecer uma versão de Mais recente.

## Como as atualizações chegam

- **Specrails Desktop** verifica ao iniciar e a cada 6 horas. Quando há uma atualização, surge um pequeno botão **Atualizar** na barra de estado assim que a aplicação fica inativa durante cerca de 30 segundos, nunca por cima de uma janela ou de uma caixa de diálogo abertas. Clique nele para abrir o cartão de atualização: transfira, instale e reinicie a partir dele. **Dispensar** ignora essa versão. Também pode clicar em **Verificar atualizações** aqui; o cartão aparece então diretamente nas Definições.
- **specrails-core** nunca se atualiza sozinho. Clique em **Procurar atualizações** no cartão do Core e depois em **Atualizar**. Os seus projetos passam para a nova framework sem reiniciar a aplicação.

## Bom saber

- Mudar de Mais recente para Estável nunca faz downgrade. Fica na sua versão até o Estável a alcançar.
- Todas as atualizações são assinadas e verificadas antes de serem instaladas, nos dois canais.

## Quando há trabalho em curso

O cartão de atualização verifica o que um reinício interromperia. Se ainda houver turnos de missão ou execuções em curso, avisa e oferece:

- **Instalar quando nada estiver em execução**: o cartão aguarda e reinicia sozinho assim que o último turno ou execução terminar.
- **Reiniciar agora**: reinicia na mesma. O trabalho interrompido volta a ser oferecido depois do reinício.

## Depois de um reinício

Se o Specrails fechar, reiniciar para uma atualização ou parar inesperadamente com trabalho em curso, a abertura seguinte mostra **Continue de onde parou**: as missões que estavam a meio de um turno e as execuções que o reinício pôs em pausa, cada uma com a sua caixa de verificação. Nada é retomado sozinho. As missões continuam na própria sessão (com uma nota curta a indicar que a aplicação reiniciou); as execuções usam o Retomar de sempre. **Agora não** descarta a lista; as execuções em pausa continuam na Caixa de entrada. Escape ou um clique fora apenas a ocultam: volta a aparecer na abertura seguinte.

É a única janela que se abre sozinha ao iniciar. Se a aplicação também parou inesperadamente, a explicação aparece como uma barra no topo da janela (nunca o bloqueia). Numa primeira instalação, a visita guiada da plataforma aguarda por uma abertura sem nenhuma das duas.
