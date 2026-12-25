# As verificações e regras do seu projeto {#existing-projects}

Um projeto que já existe tem os seus próprios testes, compilações e regras escritas. O Specrails usa-os para verificar cada Spec, para que o trabalho do agente seja medido pela mesma fasquia que o seu.

## Comandos de verificação

**Definições do projeto ▸ Comandos de verificação** lista, por repositório, as verificações que validam uma Spec: testes, verificação de tipos, uma compilação. Cada [verificação](../building/3-verification-review-and-delivery.md) executa-os no checkout da Spec, e uma falha causada pela alteração retém a entrega.

- **Detetar verificações do projeto** preenche-os a partir do que o projeto já define.
- Os **Comandos de preparação** correm antes de cada verificação, no checkout, por exemplo para instalar um navegador de que os testes precisam. Faça com que possam ser repetidos sem problema.
- Sem comandos, o Specrails usa as verificações que encontra no repositório e, se não houver, as que o agente propõe. A entrega indica-o, para que as possa guardar aqui.
- Os comandos escritos [noutro dos seus computadores](../cloud/2-several-computers.md) não correm neste até os aceitar aqui.

## Regras do projeto {#project-rules}

**Definições do projeto ▸ Regras ▸ Regras do projeto** lista as verificações que o seu projeto já corre (lint, verificação de tipos, testes, CI) e todas as regras escritas em ficheiros como `CLAUDE.md` ou `AGENTS.md`, classificadas em:

- **Aplicada**: uma verificação já a garante.
- **Automatizável**: uma verificação poderia garanti-la.
- **Apenas humana**: alguém tem de olhar.

As regras ainda não classificadas (por exemplo logo depois de adicionar o projeto, quando o inventário corre sem fornecedor) aparecem como **Não classificada**; **Refazer inventário** com um fornecedor configurado classifica-as. Quando um projeto ainda não tem comandos de verificação, **Comandos de verificação** oferece primeiro as verificações aqui encontradas.

A mesma secção contém as **Regras de um rail**: o limite e as outras regras com que começa cada Spec nova do projeto. Veja [regras e limites](../building/2-rules-and-limits.md).
