---
title: Registo de alterações
---

## 2026.12.30
Versão: **3.0.0**

Parâmetros para painéis: listas completas, nomes entre chavetas, modelos em strings entre aspas, colunas como valores, um valor para «sem filtro» e parâmetros em listas de colunas. O editor completa e verifica os nomes. Algumas consultas que antes eram aceites são agora erros; o caso mais importante é uma palavra sem aspas que não é uma coluna. Consulte as alterações de comportamento abaixo.

Novas funcionalidades:

- **Literais de data sem aspas** (Python, JavaScript, Go): `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. O tipo de literal é `date`, e o resultado é o mesmo que com o texto entre aspas. Antes, um valor destes era uma referência de coluna, e o validador dava um erro. O editor e `highlight()` mostram uma data com a classe `flyql-date`, e a sua cor é `--flyql-date-color`. Consulte [Datas](/pt/syntax/dates/).
- **Um parâmetro como lista completa** (Python, JavaScript, Go): `status in $codes` e `status not in $codes`. O valor é uma lista, e o resultado é o mesmo que para uma lista literal. Consulte [Parâmetros](/pt/syntax/parameters/#listas-completas).
- **Chavetas: `${name}`** é o mesmo que `$name`. Uma chaveta que não é fechada dá o novo errno 80, `unclosed parameter brace`.
- **Enumerar os parâmetros de uma consulta**: `parameters(node)` em Python e JavaScript, `Parameters(node)` em Go. O resultado tem o nome, a localização e o intervalo de cada utilização, por exemplo para mostrar um campo de entrada para cada parâmetro.
- **Uma opção que aceita valores que a consulta não utiliza**: `allow_unused` em Python, `allowUnused` em JavaScript, `AllowUnused` em Go. Por predefinição é um erro, como antes. Em Go, as opções estão na nova função `BindParamsWithOptions`.
- **Modelos em strings entre aspas** com a opção `interpolate`: `host like '${env}-%'`. O valor é escapado de acordo com o operador, pelo que é sempre texto numa expressão regular e num padrão de `like`. Um modificador escreve o valor à sua própria maneira, por exemplo `${hosts:csv}` depois de o anfitrião registar um modificador chamado `csv`; `raw` é o único modificador integrado. Por predefinição, uma string entre aspas continua a ser texto. Consulte [Modelos em Strings](/pt/syntax/parameters/#modelos-em-strings).
- **`ColumnRef`**: um valor de parâmetro que é o nome de uma coluna. `price > $limit` com `ColumnRef("min_price")` compara duas colunas. Um valor do tipo string é sempre uma string.
- **`Unset`**: um valor de parâmetro que indica «sem filtro». A condição é removida, como se a consulta não a tivesse, também com `!=`, `not in` e `not`. Consulte [Unset](/pt/syntax/parameters/#unset).
- **Parâmetros em listas de colunas**: `tags|split($sep)`, `host as h|href($base)`. O pacote de colunas tem os seus próprios `parameters` e `bindParams` (`bind_params`, `BindParams`), com as mesmas opções. Os novos errnos são 20 e 21.
- **Diagnóstico do validador `unknown_parameter`** (Python, JavaScript, Go), severidade `warning`, para um parâmetro que o anfitrião não define. A verificação é executada apenas quando o anfitrião dá a lista de nomes a `diagnose`: `parameters` em Python e JavaScript, `Parameters` em Go.
- **Editor**: autocompletar de nomes de parâmetros depois de `$` e `${`, também em listas e nos argumentos de funções, transformadores e renderers. A nova opção `interpolate` acrescenta autocompletar, realce e diagnósticos de `${name}` em strings entre aspas, e `modifiers` dá os nomes depois de `${name:`. Os componentes Vue e React têm as props `parameters`, `interpolate` e `modifiers`. `highlight()` e `tokenize()` também aceitam `interpolate`.

Correções de erros:

- **`not (not a = 1)` era lido como `not a = 1`** (Python, JavaScript, Go), e o filtro encontrava as linhas contrárias. Agora é o mesmo que `a = 1`.
- **ClickHouse: uma data e hora com `Z` ou um desvio dava um erro da base de dados** numa coluna `DateTime` ou `DateTime64`, também entre aspas. Os geradores escrevem agora `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`.
- **Um parâmetro no argumento de um transformador não era ligado** (Python, JavaScript, Go). `tags|split($sep)` dividia pelo texto `$sep`, e `bindParams` dava o erro `unused parameter: sep`.
- **`diagnose` dava `value_not_allowed` para um parâmetro** numa coluna com uma allowlist `values`.
- **Os geradores recusavam uma lista apenas com referências de colunas** numa coluna que não é de texto: `count in [status]` dava um erro de incompatibilidade de tipos.
- **Go e JavaScript: o intervalo de um elemento entre aspas de uma lista não incluía as suas aspas.** Agora inclui-as, como em Python.
- **O Go aceitava `$00` como parâmetro posicional.** Agora é um erro, como em Python e JavaScript.
- **Um erro numa chave perdia-se antes de `)`** (Python, JavaScript, Go): `(a||upper = 1)` era lido como uma condição com uma chave vazia. Agora é um erro.
- **O matcher e o `diagnose` não verificavam a lista `values` de uma coluna aninhada** (Python, JavaScript, Go). `user.role = 'bad'` é agora um erro, como nos geradores SQL.
- **O matcher dava um resultado errado para uma coluna de data e uma lista com uma coluna** (Python, JavaScript, Go): `day in [other_day]` não encontrava datas iguais, e `not in` encontrava.
- **Go aceitava um parâmetro posicional com um número muito grande**, e Python dava um `ValueError` com milhares de dígitos. Ambos dão agora `unbound parameter: $1`, como JavaScript.
- **Um caminho com milhares de segmentos demorava um tempo quadrático** nos geradores SQL e, no matcher, no lado direito de uma comparação (Python, JavaScript, Go). O tempo é agora linear.
- **Uma cadeia de conversões gerava um SQL muito grande** (Python, JavaScript, Go). `a|float|float|float|float|float|float = 0` dava 353 KB de SQL para PostgreSQL. Uma cadeia cujo SQL contém a coluna mais de `100` vezes é agora um erro, tal como os transformadores que geram mais de `1000000` caracteres de SQL numa instrução.
- **Go: um valor `*big.Int` dava um erro nos geradores SQL**, e um null numa lista `[]*big.Int` parava o programa. Ambos funcionam agora.
- **Go: a memória dos geradores SQL crescia com o quadrado do comprimento do filtro.** O crescimento é agora linear.
- **Um esquema serializado perdia as maiúsculas dos nomes de colunas aninhadas** (Python, JavaScript, Go): `Name` passava a `name`.
- **Editor: o autocompletar depois de `a = $` não mostrava os parâmetros, e `getQueryStatus()` indicava que `a = $x` não está completa.**

Alterações de comportamento:

- **Um valor sem aspas que não é uma coluna do esquema é agora o erro `unknown column`** nos geradores SQL e no matcher com um esquema (Python, JavaScript, Go). Antes, tornava-se uma string sem qualquer aviso: `level = error` era o mesmo que `level = 'error'`. O mesmo se aplica a um padrão sem aspas: `host like web%`. Coloque um valor desses entre aspas. Um matcher sem esquema não muda.
- **Num matcher com um esquema, uma coluna do lado direito que o registo não tem é null**, e uma comparação com ela não encontra nada, como em SQL. Antes, o nome da coluna era utilizado como uma string. Um `not` antes dessa comparação torna-a verdadeira.
- **Um `$` sem aspas no argumento de um transformador ou de um renderer inicia um parâmetro.** `split($)` é agora um erro, e `split($x)` precisa de um valor. Coloque o texto entre aspas: `split('$')`.
- **Componentes Vue e React: a predefinição de `parameters` é `null`, não um array vazio.** Um array vazio significa agora que nenhum nome é conhecido, pelo que cada parâmetro recebe um aviso.
- **O tipo de valor de uma data sem aspas na AST é agora `date`, e não `column`.** Um programa que lê a AST tem de conhecer este novo tipo.
- **O nome de um parâmetro tem apenas letras ASCII, dígitos ASCII e `_`**, agora também em Python e Go. Antes, ambos aceitavam letras de qualquer escrita, como `$имя`. Um nome assim dá agora o erro `invalid character in parameter name`, errno 5, como em JavaScript.
- **Um bind tem limites** (Python, JavaScript, Go): `100000` elementos nos parâmetros de lista e `10000000` caracteres nas strings dos valores. Um valor conta sempre que a consulta o utiliza.
- **Os nomes de colunas do esquema distinguem agora maiúsculas de minúsculas** (Python, JavaScript, Go), como sempre aconteceu nos geradores SQL. `Host` e `host` são colunas diferentes, também nas colunas aninhadas. Se o esquema só tiver `host`, `Host = 'x'` dá agora `unknown column` em `diagnose` e no editor. Antes, dois nomes que só diferem em maiúsculas e minúsculas tornavam-se uma única coluna, e a lista `values` de uma delas podia perder-se. O editor continua a ignorar as maiúsculas ao filtrar as sugestões.
- **Uma chave ou coluna pode ter no máximo 100 transformadores** (Python, JavaScript, Go). Mais do que isso dá o errno 81 num filtro e o errno 22 numa lista de colunas. Um anfitrião pode alterar o limite ao criar o parser: a opção `max_transformers`, `maxTransformers`, `MaxTransformers`. Consulte [Limites do parser](/pt/advanced/errors/#limites-do-parser).
- **Go: o caminho do módulo é agora `github.com/iamtelescope/flyql/golang/v3`.** O Go exige o sufixo `/v3` no caminho de um módulo de versão 3. Execute `go get github.com/iamtelescope/flyql/golang/v3` e acrescente `/v3` a cada importação, por exemplo `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. Os nomes dos pacotes e a API não mudam.

## 2026.12.28
Versão: **2.3.0**

Conversões de tipo para valores que são texto, um serializador de expressões de colunas e mais verificações no validador. Duas alterações podem dar um novo diagnóstico para uma consulta existente. Consulte as alterações de comportamento abaixo.

Novas funcionalidades:

- **Conversões de tipo `int` e `float`** (Python, JavaScript, Go), com os segundos nomes `toint` e `tofloat`. Uma coluna map como `Map(String, String)` contém texto, pelo que `log_attributes.status >= 500` comparava texto com um número. Agora `log_attributes.status|int >= 500` compara números. Um valor que não é um número dá null e não para a consulta. `int` não arredonda: `500.5` dá null. `nan` e `inf` dão null. Uma comparação não encontra null, também para `!=` e `not in`, e `status|int = null` encontra um valor que está em falta ou que não é um número. As regras são as mesmas em ClickHouse, PostgreSQL, StarRocks e no matcher em memória. Consulte [Transformadores](/pt/syntax/transformers/#conversões-de-tipo).
- **Tipo de valor de uma coluna map e o diagnóstico do validador `number_for_text_value`** (Python, JavaScript, Go), severidade `error`. O anfitrião pode definir o tipo dos valores de uma coluna `map`: `ValueType` em Go, `value_type` em Python, `valueType` em JavaScript. Quando é `string`, `diagnose` dá o diagnóstico para um número contra um valor do map, e a mensagem indica a conversão: `the values of 'attributes' are text; write attributes.status|int to compare as a number`. Quando não está definido, nada muda.
- **Diagnóstico do validador `invalid_regex`** (Python, JavaScript, Go), severidade `error`, para um padrão de `~` ou `!~` que não compila como uma expressão regular RE2. O Go faz a verificação, a menos que o anfitrião defina `SkipRegexCheck`. O Python faz a verificação quando o extra `[re2]` está instalado, a menos que o anfitrião passe `check_regex=False`. O JavaScript faz a verificação quando o anfitrião dá uma opção `regexEngine` a `diagnose`.
- **Uma opção de `diagnose` que torna `invalid_datetime_literal` um erro**: `StrictDatetimeLiterals` em Go, `strict_datetime_literals` em Python, `strictDatetimeLiterals` em JavaScript. O valor predefinido é um aviso, como antes.
- **Serializador de colunas** (Python, JavaScript, Go): `serialize(columns)` em Python e JavaScript, `columns.Serialize(cols)` em Go. É o inverso do parser de listas de colunas, para um programa que constrói ou altera uma expressão de colunas. Um segmento de nome fica com aspas quando precisa delas, e um argumento do tipo string é colocado entre aspas.
- **Referência para agentes de IA**: os exemplos seguem o registo de transformadores do anfitrião, pelo que o texto não mostra um transformador que o anfitrião não tem. O anfitrião pode dar um segundo registo para a secção de colunas.
- **Editor**: um transformador pode ser um segundo nome de outro (`aliasOf` em JavaScript). O editor sugere um segundo nome apenas quando o texto escrito corresponde só a esse nome.

Correções de erros:

- **Os geradores recusavam uma lista `in` numa chave com um transformador** (Python, JavaScript, Go) quando o tipo dos valores não era o tipo da coluna: `message|len in [1, 2]` era um erro. A lista é agora verificada contra a coluna apenas para uma chave sem transformador.

Alterações de comportamento:

- **`diagnose` verifica agora um literal de string contra o tipo de saída de uma cadeia de transformadores.** `message|len = 'abc'` dá `invalid_number_literal`; antes, uma chave com um transformador não era verificada.
- **`diagnose` pode dar `invalid_regex` para uma consulta que antes não dava nenhum diagnóstico**, em Go por predefinição e em Python quando `re2` está instalado. Um anfitrião que para num diagnóstico de severidade `error` para agora uma consulta dessas antes de a base de dados o fazer.
- **O editor mostra `int` e `float` para cada chave**, porque aceitam entrada de qualquer tipo.

## 2026.12.18
Versão: **2.2.0**

Uma correção para `ilike` em StarRocks, um único conjunto de regras de `like` nos matchers em memória e nos geradores SQL, um matcher `LIKE` público em JavaScript e um novo diagnóstico do validador para uma string que não é um número. Três alterações podem mudar o resultado de uma consulta existente ou de `diagnose`. Consulte as alterações de comportamento abaixo.

Novas funcionalidades:

- **Diagnóstico do validador `invalid_number_literal`** (Python, JavaScript, Go), severidade `error`. `diagnose` dá-o para um literal de string que não é um número quando o tipo da coluna é `int` ou `float`: `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. Uma base de dados não consegue converter um valor desses para o tipo da coluna, pelo que a consulta falhava antes na base de dados. Uma string que é um número, como `'5'` ou `'-1.5'`, é válida. Os operadores são `=`, `!=`, `>`, `>=`, `<`, `<=`, `in` e `not in`. Uma chave com um transformador não é verificada.
- **`compileLike(pattern, ignoreCase)` e `matchLike(compiled, value, maxSteps)`** exportadas de `flyql/matcher` (JavaScript). Um anfitrião pode fazer a correspondência de um padrão `LIKE` com uma string sem uma consulta analisada, com as mesmas regras e o mesmo limite de trabalho que o matcher. Isto aceita também um padrão que uma string FlyQL não pode conter, como um padrão que termina com uma barra invertida.
- **Referência para agentes de IA: o erro de análise de colunas errno 2** (`invalid character`, onde um nome de coluna tem de começar) está agora na lista de erros, com a indicação de que `*` não existe.

Correções de erros:

- **StarRocks: `ilike` dava SQL que o StarRocks recusa** (Python, JavaScript, Go). O gerador escrevia `ILIKE`, que o StarRocks não tem: `level ilike 'err%'` falhava com um erro de sintaxe. O gerador escreve agora `lower(level) LIKE lower('err%')`, a mesma forma que `not ilike` já tinha. Isto aplica-se a uma coluna simples, a um caminho JSON, a uma chave de mapa, a um índice de array, a um campo de struct e a uma coluna aninhada.
- **Os matchers: `%` e `_` não correspondiam a uma quebra de linha** (Python, JavaScript, Go). Para o valor `two\nlines`, `message like '%line%'` era falso nos matchers e verdadeiro em ClickHouse, PostgreSQL e StarRocks. Os wildcards correspondem agora a todos os caracteres, como em SQL. Uma mensagem de log com mais de uma linha, como um stack trace, é o caso habitual.
- **Matchers Python e JavaScript: uma barra invertida antes de um carácter que não é `%` nem `_` era removida do padrão.** `path like 'C:\dir%'` correspondia a `C:dir` e não correspondia a `C:\dir\file`. Uma barra invertida dessas é agora uma barra invertida literal, como no matcher Go e nos geradores SQL. `\%` e `\_` são um `%` e um `_` literais, como antes.

Alterações de comportamento:

- **`like`, `not like`, `ilike` e `not ilike` nos matchers podem dar um resultado diferente para um valor com uma quebra de linha**, porque `%` e `_` correspondem agora a ela. O resultado é agora o mesmo que o resultado do SQL gerado.
- **Nos matchers Python e JavaScript, um padrão com uma barra invertida antes de um carácter que não é `%` nem `_` precisa agora dessa barra invertida no valor.**
- **`diagnose` pode dar um erro para uma consulta que antes não dava nenhum diagnóstico**: uma comparação de uma coluna `int` ou `float` com uma string que não é um número. Um anfitrião que para num diagnóstico de severidade `error` para agora uma consulta dessas antes de a base de dados o fazer.
- **O SQL de `ilike` para StarRocks tem uma forma diferente** (`lower(...) LIKE lower(...)`). As linhas que seleciona são as linhas que o `ILIKE` devia selecionar.

## 2026.12.06
Versão: **2.1.0**

Uma referência para agentes de IA, um construtor de chaves, nomes de colunas entre aspas numa lista de colunas, intervalos de erro no parser de listas de colunas e as correções resultantes de uma auditoria de segurança às três implementações. Duas correções acrescentam limites que podem rejeitar uma consulta que antes era aceite: um máximo de 512 condições numa consulta e uma duração máxima de 999,999,999 segundos. Consulte as alterações de comportamento abaixo.

Correções de segurança:

- **Go: uma consulta começada por `|` parava o processo.** `Parse("|n")`, `|n=1` e `|n in [1]` davam um panic e nenhum erro. Uma chave sem nome antes de um transformador dá agora o erro de análise `empty key` (errno 60) nas três linguagens, também em formas que o Python e o JavaScript antes aceitavam, como `|n in [1]`.
- **Injeção de SQL através de um objeto `Duration`** (Python, JavaScript). Um anfitrião que criasse um `Duration` a partir de dados externos, ou que associasse um como parâmetro, podia colocar texto no intervalo SQL: o valor `0 SECOND) OR TRUE --` alterava o filtro nos três dialetos. Um `Duration` aceita agora apenas um inteiro com uma magnitude de 999,999,999 ou menos e uma das unidades `s`, `m`, `h`, `d`, `w`. O construtor, a associação de parâmetros e os geradores fazem, cada um, esta verificação, pelo que um objeto alterado não pode chegar ao SQL. O Go tem a mesma verificação (`ValidateDuration`).
- **Geradores Python: o operador de uma árvore alterada chegava ao SQL sem verificação** (ClickHouse, StarRocks). Numa comparação com `now()` ou `ago()`, o texto do operador era escrito antes da sua validação, pelo que uma árvore com o operador `IS NOT NULL OR TRUE --` dava `ts IS NOT NULL OR TRUE -- now()`. O parser não cria uma árvore assim; um anfitrião que construa ou altere uma árvore a partir de dados externos podia fazê-lo. Os três geradores Python validam agora o operador antes de todos os ramos, como o JavaScript e o Go já faziam.
- **Uma consulta plana e longa esgotava a pilha.** `n=1 or n=1 or ...` não tem parênteses, pelo que o limite de profundidade não se aplicava, mas a sua árvore tem um nível por cada condição. Com 1,000 condições, o Python lançava `RecursionError` na geração de SQL, em `diagnose`, na associação de parâmetros e na correspondência; o JavaScript falhava da mesma forma com mais condições, e a geração de SQL em Go alocava memória em proporção ao quadrado do número de condições. O parser de consultas aceita agora um máximo de 512 condições numa consulta (errno 79, `maximum number of conditions exceeded`). Consulte as alterações de comportamento abaixo.
- **Editor JavaScript: uma sugestão podia alterar a consulta.** O editor colocava na consulta o nome de uma chave descoberta ou de uma coluna tal como ele era. Um nome vindo dos dados, como `x="x" or active`, ou `x, name as stolen` no editor de colunas, tornava-se sintaxe da consulta quando o utilizador aceitava a sugestão. O editor coloca agora um nome desses entre aspas. O rótulo que o utilizador vê não muda.
- **JavaScript: os nomes de `Object.prototype` passavam na verificação do esquema e correspondiam a registos.** `diagnose` não dava o erro `unknown column` para `constructor` nem para um nome aninhado como `data.constructor`, e `match('constructor', {})` e `match('data.constructor', {data: {}})` eram verdadeiros. O esquema e o matcher leem agora apenas propriedades próprias. Um campo real com um nome desses funciona como antes.
- **Injeção em ClickHouse através de um alias de `SELECT`** (Python, JavaScript, Go). O alias era colocado entre acentos graves e apenas um acento grave contido nele era duplicado. O ClickHouse também interpreta um escape com barra invertida dentro de um identificador entre acentos graves, pelo que uma barra invertida antes do acento grave de fecho mantinha o identificador aberto e o texto a seguir tornava-se SQL: `` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` executava a subconsulta. Uma barra invertida é agora duplicada, num alias e num nome de coluna vindo do anfitrião. Se utilizadores não fiáveis puderem escrever a lista de colunas e gerar SQL para ClickHouse, atualize.

Novas funcionalidades:

- **Referência para agentes de IA** (Python, JavaScript, Go). Um texto curto que descreve a sintaxe do FlyQL e os códigos de erro, criado a partir das mesmas fontes que os parsers, para utilização num prompt. O site da documentação também o disponibiliza como `llms.txt` e `llms-full.txt`.
- **Construtor de chaves: `format_key(segments)` e `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). Constroem o texto de uma chave a partir dos seus segmentos e acrescentam aspas e escapes apenas onde o parser precisa deles, pelo que `parse_key(format_key(segments))` dá os mesmos segmentos. Consulte [Construir uma Chave a partir de Segmentos](/pt/syntax/nested-keys/#construir-uma-chave-a-partir-de-segmentos).
- **Segmentos entre aspas numa lista de colunas** (Python, JavaScript, Go). Um nome de coluna aceita as mesmas aspas que uma chave num filtro: `labels."my key"`, `data.'a.b'.c as x`. Uma aspa que não é fechada dá o novo errno 19, `invalid column name`.
- **Intervalo no `ParserError` da lista de colunas** (`range` em Python e JavaScript, `Range` em Go). Dá a posição do erro em pontos de código, a mesma unidade do intervalo de um erro de análise de uma consulta.
- **Intervalos de segmentos numa coluna analisada** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). Os validadores utilizam-nos, pelo que um diagnóstico para um segmento de um nome de coluna aponta para esse segmento também quando o nome tem aspas ou caracteres não ASCII.
- **Go: `transformers.NewRegistry()`** dá um registo vazio, para um anfitrião que não permite nenhum transformador ou apenas os seus. Um `Registry` de valor zero é agora seguro de utilizar. Consulte [Transformadores Personalizados](/pt/advanced/custom-transformers/#registo-vazio).

Correções de erros:

- **Um `|` dentro de um segmento de chave entre aspas iniciava um transformador.** `'a|b' = 1` e `parse_key("'a|b'")` falhavam. O `|` faz agora parte do segmento.
- **Uma aspa depois de uma barra invertida escapada não fechava uma chave entre aspas.** `'a\\' = 1` falhava, porque o parser lia `\'` como uma aspa escapada. O editor JavaScript tinha a mesma falha.
- **O alias predefinido de `SELECT` era cortado num `|` dentro de um segmento entre aspas** (ClickHouse, PostgreSQL, StarRocks), pelo que `m.'a|b'` e `m.'a|c'` ficavam com o mesmo alias.
- **Os geradores SQL aceitavam como índice de array texto que não é um número**, com resultados diferentes em cada linguagem. O JavaScript lia `tags.'1; DROP'` e `tags.1e3` como o índice 1, e um número muito longo dava SQL inválido; o Python aceitava `1_0` e dígitos de outros sistemas de escrita; as três liam `tags.-1` como um índice negativo. Um índice de array tem agora 1 a 9 dígitos ASCII nas três linguagens, em `WHERE` e em `SELECT`. Qualquer outro texto é um erro.
- **Os geradores JavaScript liam `constructor`, `toString` e outros nomes de `Object.prototype` como colunas.** `SELECT` dava SQL como `Object`. Estes nomes dão agora `unknown column`, em `SELECT` e num filtro, como em Python e Go.
- **PostgreSQL e StarRocks: os caracteres BEL e VT mudavam num valor de string.** Os geradores escreviam-nos como `\a` e `\v`. O PostgreSQL não tem esses escapes e lê as letras `a` e `v`. Os caracteres entram agora no literal tal como são, e também o avanço de página no caso do StarRocks. `sql_string_literal` tem a mesma correção.
- **StarRocks: um `"` num segmento entre aspas de um caminho numa string JSON alterava o caminho.** `js.'a"."b'` lia a chave `a` e depois a chave `b`. Um segmento desses é agora um erro, porque a forma entre aspas de um caminho JSON do StarRocks não tem escape para uma aspa dupla.
- **Python: uma chave JSON com uma nova linha no fim passava na verificação da chave** (ClickHouse, StarRocks). É agora um erro, como em JavaScript e Go.
- **Go, PostgreSQL: `j.007` era lido como o índice JSON 7.** É agora um erro, como em JavaScript e Python: um índice JSON não tem zeros à esquerda.
- **O teste truthy ignorava o tipo que um transformador devolve** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). `name|len` dava `length(name) != ''`, uma comparação de um número com uma string, e `message|split('.')` comparava um array com `''`. O teste utiliza agora o tipo de saída do último transformador: `!= 0` para um número, `IS NOT NULL` para um array. `not name|len` tem a mesma correção.
- **PostgreSQL: uma comparação de um valor JSON transformado utilizava a guarda de tipo errada.** `data.x|len > 1` dava `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`: a guarda vinha do número do lado direito, pelo que a condição era falsa para todas as strings, e `not (data.x|len > 1)` era verdadeira para todas as linhas. A guarda vem agora do tipo de entrada do primeiro transformador (`'string'` para `len`), e o valor transformado não tem conversão de tipo.
- **Uma comparação de um valor aninhado com `null` dava `= NULL`** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks), o que não é verdadeiro para nenhuma linha. `data.x = null`, `tags.k != null` e o mesmo para um índice de array ou um campo de struct dão agora um teste de null, por exemplo `"data"->>'x' IS NULL` em PostgreSQL e `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` em ClickHouse. Tal como nos matchers, `= null` é verdadeiro para um valor null e para um valor em falta.
- **Os matchers criavam texto a partir de um valor em falta antes de um transformador** (Python, JavaScript, Go). Para um registo sem `field`, `field|upper = 'NONE'` era verdadeiro em Python e `field|upper = 'NULL'` em JavaScript, e `field|len` era truthy. Um transformador de um valor null ou em falta dá agora null, como em SQL: `field|len` é falso, e `field|upper = null` é verdadeiro. Um transformador personalizado não recebe um valor null.
- **Matcher Go: um caminho para dentro de um array nativo era lido como um valor em falta.** Para o registo `{"arr": ["public", "secret"]}`, `arr.0="public"` era falso e `not (arr.0="public")` era verdadeiro. O Python, o JavaScript e o SQL davam o oposto. Um array vindo de uma string JSON funcionava; um `[]any` nativo funciona agora também.
- **Os matchers aceitavam como índice de array texto que não é um número.** O JavaScript lia `arr.1junk` e `arr.1e0` como o índice 1; o Python aceitava um sinal, espaços e `_`; o Go aceitava um sinal. Os matchers utilizam agora a regra dos geradores SQL: 1 a 9 dígitos ASCII. Qualquer outro texto é lido como um valor em falta.
- **Uma duração muito grande dava um intervalo errado.** Em Go, `ago(2635249153387078803w)` dava a volta para um número diferente na conversão para segundos. O Python e o JavaScript escreviam o número no SQL e a base de dados falhava. Um número de duração acima de 999,999,999 é agora o erro de análise `invalid duration value` (errno 73) nas três linguagens. Uma duração de mais de 999,999,999 segundos no total, como `ago(999999999w)`, é também um erro de análise (errno 73): o PostgreSQL dava um erro de valor fora do intervalo para ela.
- **Editor JavaScript: uma falha da verificação do esquema aparecia como "sem problemas".** O editor apanhava a exceção e não mostrava nenhum diagnóstico. Mostra agora um diagnóstico de erro com o código `invalid_ast`.

Alterações de comportamento:

- **Uma consulta pode ter no máximo 512 condições.** Uma consulta com mais dá o errno 79. Um anfitrião pode alterar o limite numa instância de `Parser` (`max_conditions`, `maxConditions`, `MaxConditions`); zero ou menos remove-o. Para muitos valores de uma chave, utilize uma lista (`id in [1, 2, 3]`), que é uma única condição. Consulte [Limites do parser](/pt/advanced/errors/#limites-do-parser).
- **Uma duração pode ser no máximo de 999,999,999 segundos** (aproximadamente 31 anos), no total para uma chamada a `ago()`. O número de cada unidade também pode ser no máximo 999,999,999. `Duration` em Python e JavaScript lança um erro para um valor que não é um inteiro, para um valor maior e para uma unidade desconhecida.
- **Uma chave sem nome é um erro de análise**: `|upper = 1`, `|n in [1]`.
- **As posições do parser de listas de colunas do JavaScript** são agora deslocamentos em pontos de código, a mesma unidade que em Python e Go. Nada muda para entrada sem caracteres fora do Plano Multilingue Básico, como um emoji.
- **O `name` de uma coluna analisada é o texto de origem.** Para um nome com aspas ou escapes, mantém-nos (`labels."my key"`); os `segments` contêm os valores descodificados. Os nomes sem aspas não mudam.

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
