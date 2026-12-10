# Escolher um modelo por papel

Planear uma alteração é mais difícil do que fazer uma edição simples. Um perfil permite dar a cada papel de agente o modelo que merece.

## Alterar um modelo

1. Abra a [página Agentes](1-meet-the-agents.md) e depois **Perfis**.
2. Selecione um perfil.
3. Escolha um modelo para cada agente.
4. Escolha **Guardar**.

A execução seguinte com esse perfil usa os novos modelos. As execuções já iniciadas mantêm os seus.

## Manter dois perfis

Uma forma simples de trabalhar é **Duplicar** o `default` duas vezes e alterar só os modelos:

- `fast`: modelos mais baratos, para alterações pequenas e seguras.
- `max`: os seus modelos mais fortes, para código desconhecido ou alterações grandes.

Os nomes usam letras minúsculas, algarismos e hífenes. Um perfil tem de manter os três papéis; se algo estiver errado, **Guardar** fica desativado e indica quantos problemas tem de corrigir.

Mantenha um modelo forte no revisor, mesmo no `fast`: é a última verificação antes de o resultado chegar até si.

## Sem perfis

Também pode escolher a [IA e o modelo de um rail](../pipeline/4-picking-an-engine-per-rail.md). Para os seus próprios loops, defina os agentes e os respetivos modelos no [Loop Builder](../pipeline/5-the-loop-builder.md).
