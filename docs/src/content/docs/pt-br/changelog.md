---
title: Registro de Mudanças
---

## 2026.11.27
Versão: **2.0.0**

Seis correções de segurança resultantes de uma revisão das três implementações, colunas aninhadas nos geradores SQL, nomes sem aspas com letras de qualquer sistema de escrita em todas as linguagens e correções de Unicode nos parsers em Go. Esta é uma versão principal: duas mudanças no matcher em JavaScript podem quebrar código existente, e o módulo Go tem um novo caminho de importação. Veja as mudanças de comportamento abaixo.

Correções de segurança:

- **Injeção no PostgreSQL pelo delimitador de `split()`** (Python, JavaScript, Go). O delimitador era escapado com `\'` dentro de um literal simples `'...'`. O PostgreSQL só interpreta um escape com barra invertida em um literal `E'...'`, então a aspa fechava a string e o restante do delimitador virava SQL: `message|split("'))) OR TRUE --") has "x"` removia as condições ao redor do filtro. O delimitador agora passa por um único codificador ciente do dialeto, que emite `E'...'` para o PostgreSQL quando o valor precisa de escape. Os parênteses ao redor do fragmento gerado não impediam isso.
- **Injeção no StarRocks por um segmento entre aspas de um caminho de struct** (Python, JavaScript, Go). Os campos de um caminho `STRUCT` eram unidos dentro de crases sem escape, então uma crase em um segmento entre aspas fechava o identificador: `` profile."role` = 0) OR TRUE -- " = 0 ``. Cada campo agora é colocado entre crases separadamente e uma crase embutida é duplicada, em todos os operadores e no `SELECT`.
- **`LIKE` / `ILIKE` em JavaScript podiam bloquear o event loop.** O matcher compilava o padrão para um `RegExp`, e um padrão com muitos curingas `%` fazia backtracking sem limite em um valor de 41 caracteres. O `LIKE` agora tem seu próprio matcher, sem backtracking. Ele divide o padrão em cada `%` e procura as partes da esquerda para a direita, então o trabalho é linear em relação ao comprimento do valor mais o comprimento do padrão: um padrão de 100 KB em um valor de 100 KB leva alguns milissegundos. Um tipo de padrão pode exigir mais trabalho, e um novo limite de trabalho o interrompe, veja `maxLikeSteps` abaixo. Os resultados são os mesmos de antes, incluindo as regras de maiúsculas e minúsculas do `ILIKE`.
- **O parser em Go copiava o token a cada caractere.** Um literal, chave, valor de lista, nome de parâmetro ou argumento de transformador longo fazia o parser alocar memória em proporção ao quadrado do seu comprimento (874 MB para um literal de 40,000 bytes). O parser agora acumula cada token em um buffer; o mesmo literal aloca 12 MB. O parser de lista de colunas do Go tinha a mesma falha em um nome de coluna, um alias, um nome de transformador ou de renderizador e nos argumentos deles (822 MB para um alias de 40,000 bytes) e recebeu a mesma correção.
- **Os parsers em Python faziam trabalho quadrático em um token longo.** O parser de consultas, o parser de chaves e o parser de lista de colunas adicionavam cada caractere a um atributo string, e o CPython copia a string inteira a cada vez. Um valor de 400,000 caracteres levava 4.4 segundos para ser analisado, e um valor de 1.6 MB, mais de um minuto. Os parsers agora acumulam cada token em uma lista; o valor de 400,000 caracteres leva 0.35 segundo.
- **Regex em JavaScript (`~`, `!~`) podia bloquear o event loop.** O matcher usava o `RegExp` integrado, que faz backtracking: um padrão como `(a+)+$` em um valor de 41 caracteres não terminava. O matcher agora não tem motor de regex padrão. O anfitrião seleciona um com a nova opção `regexEngine`, e não há fallback silencioso para o `RegExp`. Veja as mudanças de comportamento abaixo.

Se usuários não confiáveis podem escrever consultas, atualize caso você gere SQL para PostgreSQL e o transformador `split` esteja disponível, caso gere SQL para StarRocks a partir de um schema com colunas `STRUCT`, caso use o matcher em JavaScript, ou caso analise consultas ou listas de colunas em Go ou Python e não limite o comprimento delas.

Novos recursos:

- **Colunas aninhadas nos geradores SQL** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). Uma coluna de gerador pode ter filhos, cada um com seu próprio tipo, expressão SQL e valores permitidos. Uma chave como `subject.kind` passa então a ser resolvida para o filho `kind` da coluna `subject`, no `WHERE`, no `SELECT` e em uma referência de coluna no lado do valor. Antes, um gerador encontrava uma coluna apenas pelo primeiro segmento da chave e lia todos os outros segmentos como um caminho dentro dessa coluna. A ponte de schema leva os filhos ao validador e ao editor. Colunas planas se comportam como antes. Veja [Colunas Aninhadas](/pt-br/sql/#colunas-aninhadas).
- **`to_flyql_schema(columns)`** nos três pacotes de dialeto do Python (`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`). A documentação citava essa função, mas o Python não a tinha; Go e JavaScript tinham.
- **Nomes sem aspas com letras e dígitos de qualquer sistema de escrita, em todas as linguagens.** Python e Go já aceitavam `имя = 'алиса'`; o JavaScript aceitava apenas ASCII, então o editor marcava como erro uma consulta que o backend executava. O parser de consultas, o parser de lista de colunas, o validador e o editor em JavaScript agora usam a mesma regra: uma letra ou um dígito decimal de qualquer sistema de escrita, além de `_`, `-`, `:`, `/`, `@`. Outros caracteres precisam de aspas, como antes. Veja [Caracteres em Nomes de Chaves](/pt-br/syntax/nested-keys/#caracteres-em-nomes-de-chaves).
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go), exportados do pacote de transformadores. Um transformador customizado deve usá-lo para cada argumento string que colocar no SQL. Veja [Transformadores Customizados](/pt-br/advanced/custom-transformers/#segurança).
- **`quoteIdentifier(name)`** exportado de `flyql/generators/starrocks` (JavaScript).
- **Opção `regexEngine` de `match()` e `Evaluator`** (JavaScript). Ela aceita uma implementação de RE2, como `RE2JS` do pacote `re2js` (recomendado: tempo linear e o mesmo dialeto de regex dos matchers em Python e Go), uma função fábrica ou `'native'`. O FlyQL não depende de nenhum pacote RE2. Veja [Motor de Regex do JavaScript](/pt-br/syntax/pattern-matching/#motor-de-regex-do-javascript).
- **Opção `maxLikeSteps` de `match()` e `Evaluator`** (JavaScript), e a constante exportada `DEFAULT_MAX_LIKE_STEPS` (10,000,000). Ela é o limite de trabalho de uma comparação `like` / `ilike`. Zero ou menos remove o limite. Veja [Limite de Trabalho do LIKE no JavaScript](/pt-br/syntax/pattern-matching/#limite-de-trabalho-do-like-no-javascript).

Correções de bugs:

- **O Go corrompia caracteres não ASCII em chaves.** O parser de chaves transformava cada byte de um caractere multi-byte em um caractere próprio, então `msg."é"` resultava no segmento `Ã©`. Segmentos de chave, caracteres escapados e argumentos de transformador são afetados. O parser de lista de colunas do Go tinha a mesma falha em aliases e argumentos de transformador (`message as имя` resultava em `ÐÐÑ`) e rejeitava alguns nomes de coluna não ASCII.
- **Intervalos dentro de uma chave com caracteres não ASCII.** Em Go, os intervalos dos segmentos de chave e dos transformadores depois de um caractere não ASCII eram offsets em bytes somados a um offset em code points, então um diagnóstico apontava longe demais para a direita. O JavaScript tinha a mesma falha com caracteres fora do Plano Multilíngue Básico, como um emoji. Todos os intervalos agora são offsets em code points.
- **O gerador ClickHouse em Python e Go deixava um nome de coluna não ASCII sem aspas**, o que o ClickHouse rejeita. O nome agora é colocado entre crases, como o gerador JavaScript já fazia.
- **Os validadores reportavam `invalid_column_value` para uma referência de coluna não ASCII** no lado do valor, como `name = имя`. A verificação agora aceita as mesmas letras que o parser.
- **O Python lançava `ValueError` para um número muito longo.** Um parâmetro posicional como `$1` ou uma duração como `ago(1h)` com mais de 4,300 dígitos fazia `parse()` lançar o `ValueError` do limite de conversão de inteiros do CPython, que não é um erro do FlyQL. Um índice de parâmetro longo agora é analisado, e um número de duração longo resulta no erro de parser `invalid duration value`.
- **Editor JavaScript:** um filho parcialmente digitado de uma coluna com nome não ASCII (`данные.го`) não é mais marcado como coluna desconhecida enquanto o usuário digita.

Mudanças de comportamento:

- **Go: o caminho do módulo agora é `github.com/iamtelescope/flyql/golang/v2`.** O Go exige o sufixo `/v2` no caminho de um módulo de versão 2. Execute `go get github.com/iamtelescope/flyql/golang/v2` e adicione `/v2` a cada importação, por exemplo `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. Os nomes dos pacotes e a API não mudam.
- **Matcher em JavaScript: `~` e `!~` precisam de `regexEngine`.** Sem ela, eles lançam um `FlyqlError` com o novo código `regex_engine_missing`. Para manter o comportamento antigo, passe `{ regexEngine: 'native' }`. Para ter segurança com padrões vindos de usuários, passe um motor RE2; o RE2 rejeita um padrão com retrorreferência ou lookahead, como Python e Go fazem. Todos os outros operadores, incluindo `like` e `ilike`, não são afetados.
- **Matcher em JavaScript: `like` e `ilike` têm um limite de trabalho.** Uma parte do padrão que mistura texto literal e `_` entre dois `%`, como `%a_b%`, pode exigir trabalho mais que linear quando o texto dela ocorre muitas vezes no valor. Depois de 10,000,000 comparações de caracteres em uma única busca desse tipo, o matcher lança um `FlyqlError` com o novo código `like_work_limit_exceeded`. Padrões e valores comuns não chegam perto do limite, e um padrão sem uma parte desse tipo nunca é limitado. Para remover o limite, passe `{ maxLikeSteps: 0 }`.
- **As posições do parser de lista de colunas do Go** agora são offsets em code points, a mesma unidade do parser de consultas. Nada muda para entrada ASCII. Para entrada não ASCII, as posições de erro e os intervalos deixam de ser offsets em bytes.
- **Go e Python:** o parser guarda no máximo 64 caracteres de um operador chave-valor. Uma sequência mais longa de caracteres de operador sempre foi um erro; a mensagem `unknown operator` agora mostra os primeiros 64 caracteres.
- **O SQL gerado para os casos corrigidos** muda: um delimitador de `split` com aspa ou barra invertida no PostgreSQL, um nome de campo de struct com crase no StarRocks e um nome de coluna não ASCII no ClickHouse em Python e Go.

Documentação:

- [Transformadores Customizados](/pt-br/advanced/custom-transformers/#segurança) dizia que o método SQL de um transformador nunca recebe entrada do usuário. Isso estava errado: seus argumentos vêm do texto da consulta. A seção agora descreve como codificá-los.
- Novas seções: [Caracteres em Nomes de Chaves](/pt-br/syntax/nested-keys/#caracteres-em-nomes-de-chaves), colunas struct em [StarRocks](/pt-br/sql/starrocks/#colunas-struct) e uso de aspas em identificadores em [ClickHouse](/pt-br/sql/clickhouse/).
- [Correspondência de Padrões](/pt-br/syntax/pattern-matching/) e a política de segurança descrevem o matcher de `LIKE` em JavaScript, seu limite de trabalho e a opção de motor de regex.
- Correções onde a documentação não estava de acordo com o código. [Transformadores Customizados](/pt-br/advanced/custom-transformers/) usava um `TransformerType` que não existe: o tipo é `Type`, um transformador tem um membro `description`, e o exemplo em Go agora compila. [Tipos de Coluna](/pt-br/advanced/column-types/) lista 13 valores, com `DateTime`. O padrão do `debounceMs` do editor é 150 ms. O exemplo de lista em [AST](/pt-br/advanced/ast/) mostra `valuesTypes`.

## 2026.08.25
Versão: **1.4.0**

Controle sobre onde o painel de sugestões fica na página, para editores embutidos dentro de uma sobreposição do anfitrião.

Novos recursos:

- **`--flyql-panel-z-index`** (padrão `100`). A posição de empilhamento do painel era um literal, então um anfitrião cuja sobreposição ficava acima só podia resolver a colisão escrevendo uma regra sobre `.flyql-panel`. Drawers e modais costumam ficar bem acima de 100, o que escondia o painel por completo enquanto o editor continuava funcionando.
- **Prop `panelContainer` em `FlyqlEditor` e `FlyqlColumns`** (padrão `body`), nos dois pacotes. Aceita um seletor ou um elemento; o painel passa a ser portado para lá em vez de `document.body` e herda o contexto de empilhamento dele, sem aritmética de z-index. Um destino que não puder ser resolvido cai de volta em `body`, e o destino é resolvido novamente sempre que o painel abre, então uma sobreposição montada depois do editor também funciona.
- **Atributo `data-flyql-panel`** no nó portado, para que anfitriões que fecham uma sobreposição em um `mousedown` externo reconheçam o painel sem depender de um nome de classe interno. Com `panelContainer` definido, o painel é descendente da sobreposição e a verificação deixa de ser necessária.

Nada muda para os usuários atuais: o painel continua sendo portado para `document.body` e continua empilhado em 100.

## 2026.08.25
Versão: **1.3.0**

Pontos de integração para embutir os editores em um design system anfitrião: um modo de uma linha, um botão de limpar e as medidas de caixa que antes estavam fixas no código.

Novos recursos:

- **Prop `multiline` em `FlyqlEditor` e `FlyqlColumns`** (padrão `true`), nos dois pacotes. Com `false` o campo permanece em uma linha: Shift+Enter não insere mais quebra, as quebras vindas de colagem, arrastar ou IME viram espaços, e consultas longas rolam na horizontal em vez de quebrar.
- **Props `hasClear` e `clearButtonLabel`** (padrão `false` e `'Clear'`). Um botão de limpar na extremidade final, visível apenas quando o campo tem valor. Clicar esvazia o campo pelo caminho normal de alteração — o painel de sugestões fecha e os diagnósticos somem como em uma exclusão manual — e devolve o foco à entrada.
- **Novas variáveis de tema** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight` e `--flyql-border-hover`, para o raio dos cantos, o espaçamento vertical, o peso do rótulo e a borda ao passar o mouse. Todas mantêm os valores atuais, então nada muda até o anfitrião defini-las. Veja [Temas](/pt-br/editor/theming/).

Correções de bugs:

- **O espaço inicial não some mais ao rolar.** Ele ficava no `padding-inline-start` da entrada, e o espaçamento de uma caixa com rolagem horizontal só existe na posição 0, então uma consulta rolada passava por baixo do rótulo. Ambos os espaços horizontais agora ficam em `.flyql-<root>__container`, que não rola.
- **A camada de destaque não fica mais um pixel atrás do cursor na rolagem máxima.** Um `width: 100%` anulava seu deslocamento `right` — em uma caixa posicionada de forma absoluta, `width` vence `right` — deixando as duas camadas de texto com amplitudes de rolagem diferentes.
- **`Home` e `End` movem a visão, não só o cursor.** Ambos definem a seleção depois de `preventDefault()`, o que suprime a rolagem automática do navegador; em uma consulta rolável o cursor saía da tela e a tecla parecia não fazer nada.

Documentação:

- O evento `submit` e a tabela de teclado diziam Shift+Enter; os componentes sempre o emitiram em Ctrl/Cmd+Enter. Corrigido nos 11 idiomas, documentando também o comportamento real de Shift+Enter.

Anfitriões que sobrescrevem diretamente o espaçamento de `.flyql-<root>__input` devem revisá-lo: o resultado é o mesmo, mas o espaçamento horizontal passou para o contêiner.

## 2026.08.23
Versão: **1.2.0**

Os componentes do editor passaram a aceitar um rótulo de texto ao lado do ícone existente, no espaço à esquerda do campo. Veja [Componente Editor](/pt-br/editor/#rótulo-e-ícone).

Novos recursos:

- **Prop `label` em `FlyqlEditor` e `FlyqlColumns`**, tanto no pacote Vue quanto no React. O rótulo é renderizado dentro do campo, antes do texto da consulta; um rótulo muito longo é truncado com reticências na metade da largura do campo em vez de espremer a entrada. Clicar nele foca a entrada, e um rótulo de texto passa a ser o nome acessível da entrada. O Vue também expõe um slot `label` para conteúdo mais rico.
- **`icon` agora é uma prop no Vue**, onde antes existia apenas como slot. Aceita uma string (renderizada como texto), um componente, ou `false` para remover o ícone integrado; o slot `icon` continua tendo precedência sobre a prop. No React, a prop de render `icon` também aceita `false`.

Mudanças de comportamento:

- **O ícone e o rótulo compartilham um novo elemento flex de prefixo.** `.flyql-<root>__icon` não é mais posicionado de forma absoluta — ele fica dentro de `.flyql-<root>__prefix`, e o padding esquerdo da entrada não reserva mais espaço para ele. Folhas de estilo que posicionavam o ícone precisam ser atualizadas; overrides que apenas redefinem variáveis `--flyql-*` não são afetados.
- **`--flyql-code-font-family` agora usa uma pilha de fontes real** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — em vez do simples `monospace`, que era resolvido para uma fonte diferente em cada navegador (Menlo no Chrome no macOS, Courier no Safari) e mudava as métricas com as quais o ícone e o rótulo se alinham. Defina a variável explicitamente para manter o comportamento anterior.
- **O ícone de lupa integrado desceu uma unidade do viewBox**, para que seu anel — e não o anel mais o cabo — fique centralizado no texto.

Novas variáveis de tema — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset` e `--flyql-label-offset` — controlam a cor do rótulo, a caixa de linha da entrada, o espaço entre ícone, rótulo e texto, e as duas correções ópticas. Veja [Temas](/pt-br/editor/theming/).

## 2026.08.14
Versão: **1.1.1**

Correções de bugs:

- **Comparações booleanas em caminhos JSON no gerador PostgreSQL.** Um literal booleano sem aspas em um caminho JSON (`jsonb_column.enabled = true`) caía na comparação de texto padrão, gerando SQL inválido (`text = boolean`), enquanto um booleano entre aspas (`= 'true'`) era protegido por `jsonb_typeof = 'string'` e silenciosamente não correspondia a nada contra booleanos JSON. Booleanos sem aspas agora geram uma guarda `jsonb_typeof(...) = 'boolean'` com um cast `::boolean`, espelhando o tratamento de números, em Go, Python e JavaScript.

## 2026.08.12
Versão: **1.1.0**

A allowlist `values` em colunas agora é aplicada de forma consistente — e apenas onde faz sentido — nos geradores SQL, no matcher em memória e no validador. Veja [Allowlist de Valores](/pt-br/syntax/values/#allowlist-de-valores) para a semântica completa.

Mudanças de comportamento:

- **Listas `in` / `not in` são validadas contra a allowlist.** Cada elemento de lista em uma coluna com allowlist é verificado durante a geração do SQL; um elemento fora da allowlist agora falha com `unknown value` em vez de corresponder silenciosamente a zero linhas. Elementos null e referências de coluna são isentos. Consultas que antes geravam SQL com elementos de lista digitados incorretamente agora serão rejeitadas.
- **O matcher em memória aplica a allowlist.** Ao avaliar com um schema cujas colunas declaram `values`, um valor `=` / `!=` ou elemento de lista `in` fora da allowlist lança `unknown value` (antes a avaliação ocorria silenciosamente, quebrando a paridade com os geradores). A avaliação sem schema não muda.
- **Novo diagnóstico do validador `value_not_allowed`.** `diagnose()` agora emite um erro posicionado quando um valor de igualdade ou elemento de lista in fica fora da allowlist da coluna. As pontes de schema dialeto-para-core (`ToFlyQLSchema` / `toFlyQLSchema`) agora carregam `values`, então os schemas convertidos por elas participam do diagnóstico.

Para desativar a aplicação em uma coluna, remova sua lista `values` do schema.

Correções de bugs:

- **`= null` funciona em colunas com allowlist.** Null é um predicado de presença, não um valor de domínio: `col = null` / `col != null` em uma coluna com allowlist `values` agora geram `IS NULL` / `IS NOT NULL` em vez de falhar com `unknown value`.
- **Padrões não são mais verificados contra a allowlist.** Padrões `like` / `ilike` / `~` / `!~` em colunas com allowlist geram normalmente; antes, qualquer padrão que não estivesse literalmente presente na allowlist era rejeitado, tornando impossível a correspondência de padrões nessas colunas.
- **O gerador PostgreSQL em Go resolve referências de coluna do lado direito antes da verificação da allowlist.** `col = other_column` em uma coluna com allowlist agora gera uma comparação coluna-com-coluna em todos os geradores; antes, o gerador PostgreSQL em Go a rejeitava com `unknown value`, enquanto ClickHouse e StarRocks a aceitavam.

Documentação:

- Nova seção [Allowlist de Valores](/pt-br/syntax/values/#allowlist-de-valores) e uma nota [NOT IN e SQL NULL](/pt-br/syntax/lists/#not-in-e-sql-null) sobre lógica de três valores, em todos os 11 idiomas.

## 2026.07.21
Versão: **1.0.2**

Correções de bugs:

- **Offsets de caracteres consistentes para entrada não ASCII.** O parser agora percorre a entrada por code point Unicode nas três linguagens (Go percorre como `[]rune`, JavaScript como `Array.from(text)`), então os offsets de `Range` avançam um passo por caractere, independentemente da largura em bytes ou UTF-16. Antes, caracteres cirílicos e outros caracteres multi-byte/astrais dessincronizavam os offsets entre os ports em Go, JavaScript e Python.
- **Offsets de token em code points em `tokenize()`.** `tokenize()` agora reporta `start`/`end` como offsets de code points Unicode em todas as linguagens, idênticos em Python, Go e JavaScript para qualquer entrada. Antes, Go emitia spans de token com largura em bytes e JavaScript emitia spans em unidades de código UTF-16 para caracteres não ASCII (e astrais), quebrando a invariante de offsets sem lacunas.
- **Escape válido de strings no PostgreSQL.** O gerador PostgreSQL agora emite literais escape-string (`E'...'`) para valores que contêm escapes de barra invertida, como aspas ou quebras de linha. Um literal simples `'...'` trata barras invertidas literalmente sob `standard_conforming_strings` (o padrão), o que podia produzir SQL inválido; valores que não precisam de escape continuam sendo renderizados como `'...'` simples.

## 2026.05.08
Versão: **1.0.0**

Lançamento público inicial.
