# Um projeto, vários repositórios

Use uma spec partilhada quando uma funcionalidade atravessa fronteiras entre repositórios, como um endpoint de API e o cliente que o consome.

## Definir as fronteiras

Adicione os repositórios ao mesmo projeto em **Definições do projeto ▸ Geral ▸ Repositórios e pastas**, dê-lhes nome e escolha o branch de integração de cada um, por exemplo `staging`. Os novos rails e missões partem dele e **Integrar localmente** integra nele. Para publicar também o resultado, edite um repositório e ative **Fazer push depois de integrar localmente**. Na spec, selecione os repositórios afetados em **Repositórios desta spec**. Uma spec sem seleção usa o repositório principal. Um lançamento pode acrescentar âmbito, mas não pode omitir um repositório exigido pelas suas specs.

Os worktrees Git dos repositórios selecionados são preparados antes de começar a execução coordenada. Cada referência a ficheiros e cada entrega mantêm a identidade do respetivo repositório. Nas execuções com vários repositórios, os passos shell personalizados têm de indicar um repositório de forma explícita.

## Aceitar a alteração completa

O cartão de entrega tem uma secção por repositório. Reveja e integre cada um em separado. A spec partilhada só termina depois de todas as entregas exigidas serem aceites, incluindo um resultado explícito sem alterações. Uma integração bem-sucedida fica registada mesmo que outro repositório falhe; resolva e repita a parte pendente.

O Git não consegue tornar repositórios separados numa única transação atómica. Não assuma que um repositório a verde significa que a funcionalidade toda está entregue.

Alterar ou desassociar um membro fica bloqueado enquanto houver specs ou trabalho ativo que o referenciem. Desassociar nunca apaga ficheiros locais. Veja as [decisões de entrega](../missions/3-review-and-delivery.md).

## Com Intent

Um [Intent](../missions/6-intent-mode.md) também pode trabalhar em vários repositórios, cada um no seu próprio worktree, no mesmo branch. Passar a um rail entrega um pull request por repositório. Cada descrição tem um bloco “Part of a multi-repository change” que lista os repositórios irmãos com as ligações aos respetivos pull requests e “Merge after: …”. Integrar ou publicar um repositório antes daqueles de que depende é recusado com **Integre primeiro os pull requests de que depende**; ainda pode forçá-lo depois de confirmar, com **Avançar mesmo assim**.
