---
title: Registo de alterações
---

## 2026.11.27
Versão: **2.0.0**

Seis correções de segurança resultantes de uma revisão das três implementações, colunas aninhadas nos geradores SQL, nomes sem aspas com letras de qualquer sistema de escrita em todas as linguagens e correções de Unicode nos parsers Go. Esta é uma versão principal: duas alterações no matcher JavaScript podem quebrar código existente, e o módulo Go tem um novo caminho de importação. Consulte as alterações de comportamento abaixo.

Correções de segurança:

- **Injeção em PostgreSQL através do delimitador de `split()`** (Python, JavaScript, Go). O delimitador era escapado com `\'` dentro de um literal `'...'` simples. O PostgreSQL só interpreta um escape com barra invertida dentro de um literal `E'...'`, pelo que a aspa fechava a string e o resto do delimitador tornava-se SQL: `message|split("'))) OR TRUE --") has "x"` removia as condições em redor do filtro. O delimitador passa agora por um único codificador adaptado ao dialeto, que emite `E'...'` para PostgreSQL quando o valor precisa de um escape. Os parênteses em redor do fragmento gerado não o impediam.
- **Injeção em StarRocks através de um segmento entre aspas de um caminho struct** (Python, JavaScript, Go). Os campos de um caminho `STRUCT` eram unidos dentro de acentos graves sem qualquer escape, pelo que um acento grave num segmento entre aspas fechava o identificador: `` profile."role` = 0) OR TRUE -- " = 0 ``. Cada campo é agora colocado entre acentos graves separadamente e qualquer acento grave contido no nome é duplicado, em todos os operadores e em `SELECT`.
- **`LIKE` / `ILIKE` em JavaScript podiam bloquear o event loop.** O matcher compilava o padrão para um `RegExp`, e um padrão com muitos wildcards `%` fazia backtracking sem limite num valor de 41 caracteres. `LIKE` tem agora o seu próprio matcher, sem backtracking. Este divide o padrão em cada `%` e procura as partes da esquerda para a direita, pelo que o trabalho é linear no comprimento do valor mais o comprimento do padrão: um padrão de 100 KB num valor de 100 KB demora alguns milissegundos. Um tipo de padrão pode precisar de mais trabalho, e um novo limite de trabalho interrompe-o; consulte `maxLikeSteps` abaixo. Os resultados são os mesmos de antes, incluindo as regras de maiúsculas e minúsculas de `ILIKE`.
- **O parser Go copiava o token por cada carácter.** Um literal, uma chave, um valor de lista, um nome de parâmetro ou um argumento de transformador longos faziam o parser alocar memória em proporção ao quadrado do seu comprimento (874 MB para um literal de 40,000 bytes). O parser acumula agora cada token num buffer; o mesmo literal aloca 12 MB. O parser de listas de colunas do Go tinha a mesma falha para um nome de coluna, um alias, um nome de transformador ou de renderer e os respetivos argumentos (822 MB para um alias de 40,000 bytes), e tem a mesma correção.
- **Os parsers Python faziam trabalho quadrático num token longo.** O parser de consultas, o parser de chaves e o parser de listas de colunas acrescentavam cada carácter a um atributo do tipo string, e o CPython copia a string completa de cada vez. Um valor de 400,000 caracteres demorava 4.4 segundos a analisar, e um valor de 1.6 MB mais de um minuto. Os parsers acumulam agora cada token numa lista; o valor de 400,000 caracteres demora 0.35 segundos.
- **As regex em JavaScript (`~`, `!~`) podiam bloquear o event loop.** O matcher usava o `RegExp` integrado, que faz backtracking: um padrão como `(a+)+$` num valor de 41 caracteres não terminava. O matcher deixa de ter um motor de regex predefinido. O anfitrião seleciona um com a nova opção `regexEngine`, e não há recurso silencioso ao `RegExp`. Consulte as alterações de comportamento abaixo.

Se utilizadores não fiáveis puderem escrever consultas, atualize quando gerar SQL para PostgreSQL e o transformador `split` estiver disponível, quando gerar SQL para StarRocks com um esquema que tenha colunas `STRUCT`, quando usar o matcher JavaScript, ou quando analisar consultas ou listas de colunas em Go ou Python sem limitar o seu comprimento.

Novas funcionalidades:

- **Colunas aninhadas nos geradores SQL** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). Uma coluna de um gerador pode ter filhos, cada um com o seu próprio tipo, a sua expressão SQL e os seus valores permitidos. Uma chave como `subject.kind` é então resolvida para o filho `kind` da coluna `subject`, em `WHERE`, em `SELECT` e numa referência de coluna no lado do valor. Antes, um gerador encontrava uma coluna apenas pelo primeiro segmento da chave e lia todos os outros segmentos como um caminho dentro dessa coluna. A ponte de esquema transporta os filhos para o validador e para o editor. As colunas planas comportam-se como antes. Consulte [Colunas Aninhadas](/pt/sql/#colunas-aninhadas).
- **`to_flyql_schema(columns)`** nos três pacotes de dialeto Python (`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`). A documentação mencionava esta função, mas o Python não a tinha; o Go e o JavaScript tinham.
- **Nomes sem aspas com letras e dígitos de qualquer sistema de escrita, em todas as linguagens.** Python e Go já aceitavam `имя = 'алиса'`; o JavaScript aceitava apenas ASCII, pelo que o editor marcava como erro uma consulta que o backend executava. O parser de consultas, o parser de listas de colunas, o validador e o editor JavaScript usam agora a mesma regra: uma letra ou um dígito decimal de qualquer sistema de escrita, além de `_`, `-`, `:`, `/`, `@`. Os outros caracteres precisam de aspas, como antes. Consulte [Caracteres em Nomes de Chave](/pt/syntax/nested-keys/#caracteres-em-nomes-de-chave).
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go), exportadas pelo pacote de transformadores. Um transformador personalizado tem de a usar para cada argumento do tipo string que coloque no SQL. Consulte [Transformadores Personalizados](/pt/advanced/custom-transformers/#segurança).
- **`quoteIdentifier(name)`** exportada por `flyql/generators/starrocks` (JavaScript).
- **Opção `regexEngine` de `match()` e `Evaluator`** (JavaScript). Aceita uma implementação de RE2 como `RE2JS` do pacote `re2js` (recomendada: tempo linear e o mesmo dialeto de regex dos matchers Python e Go), uma função de fábrica ou `'native'`. O FlyQL não depende de nenhum pacote RE2. Consulte [Motor de Regex do JavaScript](/pt/syntax/pattern-matching/#motor-de-regex-do-javascript).
- **Opção `maxLikeSteps` de `match()` e `Evaluator`** (JavaScript), e a constante exportada `DEFAULT_MAX_LIKE_STEPS` (10,000,000). É o limite de trabalho para uma comparação `like` / `ilike`. Zero ou menos remove o limite. Consulte [Limite de Trabalho do LIKE em JavaScript](/pt/syntax/pattern-matching/#limite-de-trabalho-do-like-em-javascript).

Correções de erros:

- **O Go corrompia caracteres não ASCII nas chaves.** O parser de chaves transformava cada byte de um carácter multibyte num carácter próprio, pelo que `msg."é"` dava o segmento `Ã©`. São afetados os segmentos de chave, os caracteres escapados e os argumentos de transformadores. O parser de listas de colunas do Go tinha a mesma falha nos aliases e nos argumentos de transformadores (`message as имя` dava `ÐÐÑ`) e rejeitava alguns nomes de colunas não ASCII.
- **Intervalos dentro de uma chave com caracteres não ASCII.** Em Go, os intervalos dos segmentos de chave e dos transformadores depois de um carácter não ASCII eram deslocamentos em bytes somados a um deslocamento em pontos de código, pelo que um diagnóstico apontava demasiado para a direita. O JavaScript tinha a mesma falha para caracteres fora do Plano Multilingue Básico, como um emoji. Todos os intervalos são agora deslocamentos em pontos de código.
- **O gerador ClickHouse em Python e Go deixava sem aspas um nome de coluna não ASCII**, o que o ClickHouse rejeita. O nome é agora colocado entre acentos graves, como o gerador JavaScript já fazia.
- **Os validadores reportavam `invalid_column_value` para uma referência de coluna não ASCII** no lado do valor, como `name = имя`. A verificação aceita agora as mesmas letras que o parser.
- **O Python lançava `ValueError` para um número muito longo.** Um parâmetro posicional como `$1` ou uma duração como `ago(1h)` com mais de 4,300 dígitos fazia `parse()` lançar o `ValueError` do limite de conversão de inteiros do CPython, que não é um erro do FlyQL. Um índice de parâmetro longo é agora analisado, e um número de duração longo dá o erro do parser `invalid duration value`.
- **Editor JavaScript:** um filho parcialmente escrito de uma coluna com nome não ASCII (`данные.го`) já não é marcado como coluna desconhecida enquanto o utilizador escreve.

Alterações de comportamento:

- **Go: o caminho do módulo é agora `github.com/iamtelescope/flyql/golang/v2`.** O Go exige o sufixo `/v2` no caminho de um módulo de versão 2. Execute `go get github.com/iamtelescope/flyql/golang/v2` e acrescente `/v2` a cada importação, por exemplo `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. Os nomes dos pacotes e a API não mudam.
- **Matcher JavaScript: `~` e `!~` precisam de `regexEngine`.** Sem essa opção lançam um `FlyqlError` com o novo código `regex_engine_missing`. Para manter o comportamento anterior, passe `{ regexEngine: 'native' }`. Para ter segurança com padrões de utilizadores, passe um motor RE2; o RE2 rejeita um padrão com uma retrorreferência ou um lookahead, tal como Python e Go. Os outros operadores, incluindo `like` e `ilike`, não são afetados.
- **Matcher JavaScript: `like` e `ilike` têm um limite de trabalho.** Uma parte do padrão que misture texto literal e `_` entre dois `%`, como `%a_b%`, pode precisar de mais do que trabalho linear quando o seu texto ocorre muitas vezes no valor. Depois de 10,000,000 comparações de caracteres numa dessas procuras, o matcher lança um `FlyqlError` com o novo código `like_work_limit_exceeded`. Os padrões e valores habituais não chegam perto do limite, e um padrão sem uma parte desse tipo nunca é limitado. Para remover o limite, passe `{ maxLikeSteps: 0 }`.
- **As posições do parser de listas de colunas do Go** são agora deslocamentos em pontos de código, a mesma unidade do parser de consultas. Nada muda para entrada ASCII. Para entrada não ASCII, as posições de erro e os intervalos deixam de ser deslocamentos em bytes.
- **Go e Python:** o parser guarda no máximo 64 caracteres de um operador chave-valor. Uma sequência mais longa de caracteres de operador sempre foi um erro; a mensagem `unknown operator` mostra agora os primeiros 64 caracteres.
- **O SQL gerado para os casos corrigidos** muda: um delimitador de `split` com uma aspa ou uma barra invertida em PostgreSQL, um nome de campo struct com um acento grave em StarRocks e um nome de coluna não ASCII em ClickHouse em Python e Go.

Documentação:

- [Transformadores Personalizados](/pt/advanced/custom-transformers/#segurança) dizia que o método SQL de um transformador nunca recebe dados do utilizador. Estava errado: os seus argumentos vêm do texto da consulta. A secção descreve agora como os codificar.
- Novas secções: [Caracteres em Nomes de Chave](/pt/syntax/nested-keys/#caracteres-em-nomes-de-chave), colunas struct em [StarRocks](/pt/sql/starrocks/#colunas-struct) e colocação de identificadores entre aspas em [ClickHouse](/pt/sql/clickhouse/).
- [Correspondência de Padrões](/pt/syntax/pattern-matching/) e a política de segurança descrevem o matcher de `LIKE` do JavaScript, o seu limite de trabalho e a opção do motor de regex.
- Correções nos pontos em que a documentação não correspondia ao código. [Transformadores Personalizados](/pt/advanced/custom-transformers/) usava um `TransformerType` que não existe: o tipo é `Type`, um transformador tem um membro `description`, e o exemplo em Go agora compila. [Tipos de colunas](/pt/advanced/column-types/) lista 13 valores, com `DateTime`. O valor por omissão de `debounceMs` do editor é 150 ms. O exemplo de lista em [AST](/pt/advanced/ast/) mostra `valuesTypes`.

## 2026.08.25
Versão: **1.4.0**

Controlo sobre onde o painel de sugestões fica na página, para editores incorporados numa sobreposição do anfitrião.

Novas funcionalidades:

- **`--flyql-panel-z-index`** (por omissão `100`). A posição de empilhamento do painel era um literal, pelo que um anfitrião cuja sobreposição ficava acima só podia resolver a colisão escrevendo uma regra sobre `.flyql-panel`. Drawers e modais situam-se habitualmente bem acima de 100, o que escondia o painel por completo enquanto o editor continuava a funcionar — a consulta continuava a ser analisada e as sugestões continuavam a ser calculadas, mas nada ficava visível.
- **Prop `panelContainer` em `FlyqlEditor` e `FlyqlColumns`** (por omissão `body`), em ambos os pacotes. Aceita um seletor ou um elemento; o painel passa a ser portado para lá em vez de `document.body` e herda o contexto de empilhamento desse elemento, pelo que não é necessária aritmética de z-index. Um destino que não possa ser resolvido recai em `body`, e o destino é resolvido de novo sempre que o painel abre, pelo que uma sobreposição do anfitrião montada depois do editor também é detetada.
- **Atributo `data-flyql-panel`** no nó portado, para que anfitriões que fecham uma sobreposição num `mousedown` exterior reconheçam o painel sem depender de um nome de classe interno. Com `panelContainer` definido, o painel é descendente da sobreposição e essa verificação deixa de ser necessária.

Nada muda para os utilizadores atuais: o painel continua a ser portado para `document.body` e continua empilhado em 100.

## 2026.08.25
Versão: **1.3.0**

Pontos de ligação para integrar os editores num sistema de design anfitrião: um modo de uma linha, um botão de limpar e as medidas de caixa que antes estavam fixas no código.

Novas funcionalidades:

- **Prop `multiline` em `FlyqlEditor` e `FlyqlColumns`** (por omissão `true`), em ambos os pacotes. Com `false` o campo mantém-se numa linha: Shift+Enter deixa de inserir quebra, as quebras vindas de colagem, largada ou IME passam a espaços, e as consultas longas deslocam-se na horizontal em vez de mudarem de linha.
- **Props `hasClear` e `clearButtonLabel`** (por omissão `false` e `'Clear'`). Um botão de limpar na extremidade final, visível apenas quando o campo tem valor. Clicar nele esvazia o campo pelo caminho normal de alteração do valor — o painel de sugestões fecha e os diagnósticos desaparecem tal como numa eliminação manual — e devolve o foco à entrada.
- **Novas variáveis de tema** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight` e `--flyql-border-hover`, para o raio dos cantos, o espaçamento vertical, o peso do rótulo e a borda ao passar o rato. Todas têm por omissão os valores atuais, pelo que nada muda até o anfitrião as definir. Consulte [Temas](/pt/editor/theming/).

Correções de erros:

- **O espaço inicial já não desaparece ao deslocar.** Vivia no `padding-inline-start` da entrada, e o espaçamento de uma caixa com deslocamento horizontal só existe na posição de deslocamento 0, pelo que uma consulta deslocada passava por baixo do rótulo. Ambos os espaços horizontais estão agora em `.flyql-<root>__container`, que não se desloca.
- **A camada de realce já não fica atrás do cursor no deslocamento máximo.** Um `width: 100%` na camada anulava o seu desvio `right` — numa caixa posicionada de forma absoluta, `width` vence `right` — deixando as duas camadas de texto com amplitudes de deslocamento diferentes.
- **`Home` e `End` movem a vista, não apenas o cursor.** Ambos definem a seleção depois de `preventDefault()`, o que suprime o deslocamento automático do navegador para a vista; numa consulta deslocável o cursor saía do ecrã e a tecla parecia não fazer nada.

Documentação:

- O evento `submit` e a tabela de teclado indicavam Shift+Enter; os componentes sempre o emitiram em Ctrl/Cmd+Enter. Corrigido nos 11 idiomas, documentando também o comportamento real de Shift+Enter.

Anfitriões que substituam diretamente o espaçamento de `.flyql-<root>__input` devem verificá-lo de novo: o resultado apresentado é o mesmo, mas o espaçamento horizontal passou para o contentor.

## 2026.08.23
Versão: **1.2.0**

Os componentes do editor passaram a aceitar um rótulo de texto ao lado do ícone existente, no espaço à esquerda do campo. Consulte [Componente Editor](/pt/editor/#rótulo-e-ícone).

Novas funcionalidades:

- **Prop `label` em `FlyqlEditor` e `FlyqlColumns`**, tanto no pacote Vue como no React. O rótulo é apresentado dentro do campo, antes do texto da consulta; um rótulo demasiado longo é truncado com reticências a metade da largura do campo em vez de comprimir a entrada. Clicar nele foca a entrada, e um rótulo de texto passa a ser o nome acessível da entrada. O Vue disponibiliza ainda um slot `label` para conteúdo mais rico.
- **`icon` é agora uma prop no Vue**, onde antes só existia como slot. Aceita uma string (apresentada como texto), um componente, ou `false` para remover o ícone integrado; o slot `icon` continua a ter precedência sobre a prop. No React, a prop de render `icon` existente aceita agora também `false`.

Alterações de comportamento:

- **O ícone e o rótulo partilham um novo elemento flex de prefixo.** `.flyql-<root>__icon` deixou de ter posicionamento absoluto — passa a viver dentro de `.flyql-<root>__prefix`, e o espaçamento esquerdo da entrada já não reserva espaço para ele. As folhas de estilo que posicionavam o ícone precisam de ser atualizadas; as substituições que apenas redefinem variáveis `--flyql-*` não são afetadas.
- **`--flyql-code-font-family` passa a ter por omissão uma pilha de tipos de letra real** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — em vez do simples `monospace`, que era resolvido para um tipo de letra diferente em cada navegador (Menlo no Chrome em macOS, Courier no Safari) e alterava as métricas com que o ícone e o rótulo se alinham. Defina a variável explicitamente para manter o comportamento anterior.
- **O ícone de lupa integrado desceu uma unidade do viewBox**, para que o seu anel — e não o anel mais a pega — fique centrado no texto.

Novas variáveis de tema — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset` e `--flyql-label-offset` — expõem a cor do rótulo, a caixa de linha da entrada, o espaço entre ícone, rótulo e texto, e os dois ajustes óticos de alinhamento. Consulte [Temas](/pt/editor/theming/).

## 2026.08.14
Versão: **1.1.1**

Correções de erros:

- **Comparações booleanas em caminhos JSON no gerador PostgreSQL.** Um literal booleano simples num caminho JSON (`jsonb_column.enabled = true`) caía na comparação de texto por omissão, gerando SQL inválido (`text = boolean`), enquanto um booleano entre aspas (`= 'true'`) era protegido por `jsonb_typeof = 'string'` e silenciosamente não correspondia a nada face a booleanos JSON. Os booleanos simples geram agora uma guarda `jsonb_typeof(...) = 'boolean'` com um cast `::boolean`, à semelhança do tratamento de números, em Go, Python e JavaScript.

## 2026.08.12
Versão: **1.1.0**

A allowlist `values` nas colunas é agora aplicada de forma consistente — e apenas onde faz sentido — nos geradores SQL, no matcher em memória e no validador. Consulte [Allowlist de Valores](/pt/syntax/values/#allowlist-de-valores) para a semântica completa.

Alterações de comportamento:

- **As listas `in` / `not in` são validadas contra a allowlist.** Cada elemento de lista numa coluna com allowlist é verificado durante a geração de SQL; um elemento fora da allowlist falha agora com `unknown value` em vez de corresponder silenciosamente a zero linhas. Elementos null e referências de coluna estão isentos. Consultas que anteriormente geravam SQL com elementos de lista com gralhas serão agora rejeitadas.
- **O matcher em memória aplica a allowlist.** Ao avaliar com um esquema cujas colunas declaram `values`, um valor `=` / `!=` ou um elemento de lista `in` fora da allowlist lança `unknown value` (anteriormente avaliava silenciosamente, quebrando a paridade com os geradores). A avaliação sem esquema mantém-se inalterada.
- **Novo diagnóstico do validador `value_not_allowed`.** `diagnose()` emite agora um erro posicionado quando um valor de igualdade ou um elemento de lista in fica fora da allowlist da coluna. As pontes de esquema dialeto-para-núcleo (`ToFlyQLSchema` / `toFlyQLSchema`) transportam agora `values`, pelo que os esquemas convertidos participam no diagnóstico.

Para desativar a aplicação numa coluna, remova a sua lista `values` do esquema.

Correções de erros:

- **`= null` funciona em colunas com allowlist.** Null é um predicado de presença, não um valor de domínio: `col = null` / `col != null` numa coluna com uma allowlist `values` geram agora `IS NULL` / `IS NOT NULL` em vez de falharem com `unknown value`.
- **Os padrões deixaram de ser verificados contra a allowlist.** Padrões `like` / `ilike` / `~` / `!~` em colunas com allowlist geram normalmente; anteriormente, qualquer padrão que não estivesse literalmente presente na allowlist era rejeitado, tornando impossível a correspondência de padrões nessas colunas.
- **O gerador PostgreSQL de Go resolve referências de coluna no lado direito antes da verificação da allowlist.** `col = other_column` numa coluna com allowlist gera agora uma comparação coluna-a-coluna em todos os geradores; anteriormente, o gerador PostgreSQL de Go rejeitava-a com `unknown value`, enquanto ClickHouse e StarRocks a aceitavam.

Documentação:

- Nova secção [Allowlist de Valores](/pt/syntax/values/#allowlist-de-valores) e uma nota [NOT IN e o NULL do SQL](/pt/syntax/lists/#not-in-e-o-null-do-sql) sobre lógica de três valores, em todos os 11 idiomas.

## 2026.07.21
Versão: **1.0.2**

Correções de erros:

- **Deslocamentos de caracteres consistentes para entrada não ASCII.** O parser percorre agora a entrada por ponto de código Unicode nas três linguagens (Go percorre como `[]rune`, JavaScript como `Array.from(text)`), pelo que os deslocamentos de `Range` avançam um passo por carácter, independentemente da largura em bytes ou em UTF-16. Anteriormente, caracteres cirílicos e outros caracteres multibyte/astrais dessincronizavam os deslocamentos entre as implementações Go, JavaScript e Python.
- **Deslocamentos de tokens em pontos de código em `tokenize()`.** `tokenize()` reporta agora `start`/`end` como deslocamentos em pontos de código Unicode em todas as linguagens, idênticos entre Python, Go e JavaScript para qualquer entrada. Anteriormente, o Go emitia extensões de tokens em largura de bytes e o JavaScript emitia extensões em unidades de código UTF-16 para caracteres não ASCII (e astrais), quebrando a invariante de deslocamentos sem lacunas.
- **Escape válido de strings em PostgreSQL.** O gerador PostgreSQL emite agora literais de string com escape (`E'...'`) para valores que contêm sequências de escape com barra invertida, como aspas ou novas linhas. Um literal simples `'...'` trata as barras invertidas literalmente sob `standard_conforming_strings` (o valor predefinido), o que podia produzir SQL inválido; os valores que não precisam de escape continuam a ser apresentados como `'...'` simples.

## 2026.05.08
Versão: **1.0.0**

Lançamento público inicial.
