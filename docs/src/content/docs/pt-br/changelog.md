---
title: Registro de Mudanças
---

## 2026.12.30
Versão: **3.0.0**

Parâmetros para dashboards: listas completas, nomes entre chaves, templates em strings entre aspas, colunas como valores, um valor para "sem filtro" e parâmetros em listas de colunas. O editor completa e verifica os nomes. Algumas consultas que antes eram aceitas agora são erros; o caso mais importante é uma palavra sem aspas que não é uma coluna. Veja as mudanças de comportamento abaixo.

Novos recursos:

- **Literais de data sem aspas** (Python, JavaScript, Go): `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. O tipo de literal é `date`, e o resultado é o mesmo do texto entre aspas. Antes, um valor assim era uma referência de coluna, e o validador gerava um erro. O editor e `highlight()` mostram uma data com a classe `flyql-date`, e a cor dela é `--flyql-date-color`. Veja [Datas](/pt-br/syntax/dates/).
- **Um parâmetro como lista completa** (Python, JavaScript, Go): `status in $codes` e `status not in $codes`. O valor é uma lista, e o resultado é o mesmo de uma lista literal. Veja [Parâmetros](/pt-br/syntax/parameters/#listas-completas).
- **Chaves: `${name}`** é o mesmo que `$name`. Uma chave que não é fechada gera o novo errno 80, `unclosed parameter brace`.
- **Listar os parâmetros de uma consulta**: `parameters(node)` em Python e JavaScript, `Parameters(node)` em Go. O resultado tem o nome, a localização e o intervalo de cada uso, por exemplo para mostrar um campo de entrada para cada parâmetro.
- **Uma opção que aceita valores que a consulta não usa**: `allow_unused` em Python, `allowUnused` em JavaScript, `AllowUnused` em Go. O padrão é um erro, como antes. Em Go, as opções estão na nova função `BindParamsWithOptions`.
- **Templates em strings entre aspas** com a opção `interpolate`: `host like '${env}-%'`. O valor é escapado de acordo com o operador, então ele é sempre texto em uma expressão regular e em um padrão `like`. Um modificador escreve o valor do seu próprio jeito, por exemplo `${hosts:csv}` depois que o anfitrião registra um modificador chamado `csv`; `raw` é o único modificador integrado. Por padrão, uma string entre aspas continua sendo texto. Veja [Templates em Strings](/pt-br/syntax/parameters/#templates-em-strings).
- **`ColumnRef`**: um valor de parâmetro que é o nome de uma coluna. `price > $limit` com `ColumnRef("min_price")` compara duas colunas. Um valor string é sempre uma string.
- **`Unset`**: um valor de parâmetro que indica "sem filtro". A condição é removida, como se a consulta não a tivesse, também com `!=`, `not in` e `not`. Veja [Unset](/pt-br/syntax/parameters/#unset).
- **Parâmetros em listas de colunas**: `tags|split($sep)`, `host as h|href($base)`. O pacote de colunas tem seus próprios `parameters` e `bindParams` (`bind_params`, `BindParams`), com as mesmas opções. Os novos errnos são 20 e 21.
- **Diagnóstico do validador `unknown_parameter`** (Python, JavaScript, Go), severidade `warning`, para um parâmetro que o anfitrião não define. A verificação é executada somente quando o anfitrião fornece a lista de nomes ao `diagnose`: `parameters` em Python e JavaScript, `Parameters` em Go.
- **Editor**: autocomplete de nomes de parâmetros depois de `$` e `${`, também em listas e nos argumentos de funções, transformadores e renderizadores. A nova opção `interpolate` adiciona autocomplete, destaque e diagnósticos de `${name}` em strings entre aspas, e `modifiers` fornece os nomes depois de `${name:`. Os componentes Vue e React têm as props `parameters`, `interpolate` e `modifiers`. `highlight()` e `tokenize()` também aceitam `interpolate`.

Correções de bugs:

- **`not (not a = 1)` era lido como `not a = 1`** (Python, JavaScript, Go), e o filtro encontrava as linhas contrárias. Agora é o mesmo que `a = 1`.
- **ClickHouse: uma data e hora com `Z` ou um offset gerava um erro do banco de dados** em uma coluna `DateTime` ou `DateTime64`, também entre aspas. Agora os geradores escrevem `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`.
- **Um parâmetro no argumento de um transformador não passava pelo bind** (Python, JavaScript, Go). `tags|split($sep)` dividia pelo texto `$sep`, e `bindParams` gerava o erro `unused parameter: sep`.
- **O `diagnose` gerava `value_not_allowed` para um parâmetro** em uma coluna com uma allowlist `values`.
- **Os geradores recusavam uma lista somente com referências de colunas** em uma coluna que não é de texto: `count in [status]` gerava um erro de incompatibilidade de tipos.
- **Go e JavaScript: o intervalo de um elemento entre aspas de uma lista não incluía as aspas.** Agora ele as inclui, como em Python.
- **O Go aceitava `$00` como parâmetro posicional.** Agora isso é um erro, como em Python e JavaScript.
- **Um erro em uma chave se perdia antes de `)`** (Python, JavaScript, Go): `(a||upper = 1)` era lido como uma condição com uma chave vazia. Agora é um erro.
- **O matcher e o `diagnose` não verificavam a lista `values` de uma coluna aninhada** (Python, JavaScript, Go). `user.role = 'bad'` agora é um erro, como nos geradores SQL.
- **O matcher dava um resultado errado para uma coluna de data e uma lista com uma coluna** (Python, JavaScript, Go): `day in [other_day]` não encontrava datas iguais, e `not in` encontrava.
- **Go aceitava um parâmetro posicional com um número muito grande**, e Python dava um `ValueError` com milhares de dígitos. Agora os dois dão `unbound parameter: $1`, como JavaScript.
- **Um caminho com milhares de segmentos levava tempo quadrático** nos geradores SQL e, no matcher, no lado direito de uma comparação (Python, JavaScript, Go). Agora o tempo é linear.
- **Uma cadeia de conversões gerava um SQL muito grande** (Python, JavaScript, Go). `a|float|float|float|float|float|float = 0` dava 353 KB de SQL para PostgreSQL. Uma cadeia cujo SQL contém a coluna mais de `100` vezes agora é um erro, assim como transformadores que geram mais de `1000000` caracteres de SQL em uma instrução.
- **Go: um valor `*big.Int` dava erro nos geradores SQL**, e um null em uma lista `[]*big.Int` parava o programa. Agora ambos funcionam.
- **Go: a memória dos geradores SQL crescia com o quadrado do comprimento do filtro.** Agora o crescimento é linear.
- **Um schema serializado perdia as maiúsculas dos nomes de colunas aninhadas** (Python, JavaScript, Go): `Name` virava `name`.
- **Editor: o autocomplete depois de `a = $` não mostrava os parâmetros, e `getQueryStatus()` indicava que `a = $x` não está completa.**

Mudanças de comportamento:

- **Um valor sem aspas que não é uma coluna do schema agora é o erro `unknown column`** nos geradores SQL e no matcher com um schema (Python, JavaScript, Go). Antes, ele se tornava uma string sem nenhum aviso: `level = error` era o mesmo que `level = 'error'`. O mesmo vale para um padrão sem aspas: `host like web%`. Coloque um valor desses entre aspas. Um matcher sem schema não muda.
- **Em um matcher com um schema, uma coluna no lado direito que o registro não tem é null**, e uma comparação com ela não encontra nada, como em SQL. Antes, o nome da coluna era usado como uma string. Um `not` antes dessa comparação a torna verdadeira.
- **Um `$` sem aspas no argumento de um transformador ou de um renderizador inicia um parâmetro.** `split($)` agora é um erro, e `split($x)` precisa de um valor. Coloque o texto entre aspas: `split('$')`.
- **Componentes Vue e React: o padrão de `parameters` é `null`, não um array vazio.** Um array vazio agora significa que nenhum nome é conhecido, então cada parâmetro recebe um aviso.
- **O tipo de valor de uma data sem aspas na AST agora é `date`, não `column`.** Um programa que lê a AST deve conhecer esse novo tipo.
- **O nome de um parâmetro tem apenas letras ASCII, dígitos ASCII e `_`**, agora também em Python e Go. Antes, os dois aceitavam letras de qualquer escrita, como `$имя`. Um nome assim agora gera o erro `invalid character in parameter name`, errno 5, como em JavaScript.
- **Um bind tem limites** (Python, JavaScript, Go): `100000` elementos nos parâmetros de lista e `10000000` caracteres nas strings dos valores. Um valor conta cada vez que a consulta o usa.
- **Os nomes de colunas do schema agora diferenciam maiúsculas de minúsculas** (Python, JavaScript, Go), como sempre foi nos geradores SQL. `Host` e `host` são colunas diferentes, também em colunas aninhadas. Se o schema só tem `host`, `Host = 'x'` agora resulta em `unknown column` no `diagnose` e no editor. Antes, dois nomes que só diferem em maiúsculas e minúsculas viravam uma única coluna, e a lista `values` de uma delas podia se perder. O editor continua ignorando as maiúsculas ao filtrar as sugestões.
- **Uma chave ou coluna pode ter no máximo 100 transformadores** (Python, JavaScript, Go). Mais do que isso resulta no errno 81 em um filtro e no errno 22 em uma lista de colunas. Um anfitrião pode alterar o limite ao criar o parser: a opção `max_transformers`, `maxTransformers`, `MaxTransformers`. Veja [Limites do parser](/pt-br/advanced/errors/#limites-do-parser).
- **Go: o caminho do módulo agora é `github.com/iamtelescope/flyql/golang/v3`.** O Go exige o sufixo `/v3` no caminho de um módulo de versão 3. Execute `go get github.com/iamtelescope/flyql/golang/v3` e adicione `/v3` a cada importação, por exemplo `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. Os nomes dos pacotes e a API não mudam.

## 2026.12.28
Versão: **2.3.0**

Conversões de tipo para valores que são texto, um serializador para listas de colunas e mais verificações no validador. Duas mudanças podem gerar um novo diagnóstico para uma consulta existente. Veja as mudanças de comportamento abaixo.

Novos recursos:

- **Conversões de tipo `int` e `float`** (Python, JavaScript, Go), com os nomes alternativos `toint` e `tofloat`. Uma coluna map como `Map(String, String)` contém texto, então `log_attributes.status >= 500` comparava texto com um número. Agora `log_attributes.status|int >= 500` compara números. Um valor que não é um número resulta em null e não interrompe a consulta. O `int` não arredonda: `500.5` resulta em null. `nan` e `inf` resultam em null. Uma comparação não encontra null, também para `!=` e `not in`, e `status|int = null` encontra um valor que está ausente ou não é um número. As regras são as mesmas no ClickHouse, no PostgreSQL, no StarRocks e no matcher em memória. Veja [Transformadores](/pt-br/syntax/transformers/#conversões-de-tipo).
- **Tipo de valor de uma coluna map e o diagnóstico do validador `number_for_text_value`** (Python, JavaScript, Go), severidade `error`. O anfitrião pode definir o tipo dos valores de uma coluna `map`: `ValueType` em Go, `value_type` em Python, `valueType` em JavaScript. Quando ele é `string`, o `diagnose` reporta o diagnóstico para um número comparado com um valor do map, e a mensagem indica a conversão: `the values of 'attributes' are text; write attributes.status|int to compare as a number`. Quando ele não é definido, nada muda.
- **Diagnóstico do validador `invalid_regex`** (Python, JavaScript, Go), severidade `error`, para um padrão `~` ou `!~` que não compila como uma expressão regular RE2. O Go faz a verificação, a menos que o anfitrião defina `SkipRegexCheck`. O Python a faz quando o extra `[re2]` está instalado, a menos que o anfitrião passe `check_regex=False`. O JavaScript a faz quando o anfitrião fornece uma opção `regexEngine` ao `diagnose`.
- **Uma opção do `diagnose` que torna `invalid_datetime_literal` um erro**: `StrictDatetimeLiterals` em Go, `strict_datetime_literals` em Python, `strictDatetimeLiterals` em JavaScript. O padrão é um aviso, como antes.
- **Serializador de lista de colunas** (Python, JavaScript, Go): `serialize(columns)` em Python e JavaScript, `columns.Serialize(cols)` em Go. Ele é o inverso do parser de lista de colunas, para um programa que constrói ou altera uma lista de colunas. Um segmento de nome recebe aspas quando precisa delas, e um argumento string é colocado entre aspas.
- **Referência para agentes de IA**: os exemplos seguem o registro de transformadores do anfitrião, então o texto não mostra um transformador que o anfitrião não tem. O anfitrião pode fornecer um segundo registro para a seção de colunas.
- **Editor**: um transformador pode ser um nome alternativo para outro (`aliasOf` em JavaScript). O editor sugere um nome alternativo somente quando o texto digitado corresponde apenas a esse nome.

Correções de bugs:

- **Os geradores recusavam uma lista `in` em uma chave com um transformador** (Python, JavaScript, Go) quando o tipo dos valores não era o tipo da coluna: `message|len in [1, 2]` era um erro. A lista agora é verificada em relação à coluna somente para uma chave sem transformador.

Mudanças de comportamento:

- **O `diagnose` agora verifica um literal string em relação ao tipo de saída de uma cadeia de transformadores.** `message|len = 'abc'` gera `invalid_number_literal`; antes, uma chave com um transformador não era verificada.
- **O `diagnose` pode gerar `invalid_regex` para uma consulta que antes não gerava nenhum diagnóstico**, em Go por padrão e em Python quando o `re2` está instalado. Um anfitrião que para em um diagnóstico de severidade `error` agora para uma consulta dessas antes que o banco de dados o faça.
- **O editor mostra `int` e `float` para cada chave**, porque eles aceitam entrada de qualquer tipo.

## 2026.12.18
Versão: **2.2.0**

Uma correção para o `ilike` no StarRocks, um único conjunto de regras de `like` nos matchers em memória e nos geradores SQL, um matcher `LIKE` público em JavaScript e um novo diagnóstico do validador para uma string que não é um número. Três mudanças podem alterar o resultado de uma consulta existente ou do `diagnose`. Veja as mudanças de comportamento abaixo.

Novos recursos:

- **Diagnóstico do validador `invalid_number_literal`** (Python, JavaScript, Go), severidade `error`. O `diagnose` o reporta para um literal string que não é um número quando o tipo da coluna é `int` ou `float`: `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. Um banco de dados não consegue converter um valor desses para o tipo da coluna, então antes a consulta falhava no banco de dados. Uma string que é um número, como `'5'` ou `'-1.5'`, é válida. Os operadores são `=`, `!=`, `>`, `>=`, `<`, `<=`, `in` e `not in`. Uma chave com um transformador não é verificada.
- **`compileLike(pattern, ignoreCase)` e `matchLike(compiled, value, maxSteps)`** exportadas de `flyql/matcher` (JavaScript). Um anfitrião pode fazer a correspondência de um padrão `LIKE` com uma string sem uma consulta parseada, com as mesmas regras e o mesmo limite de trabalho do matcher. Isso também aceita um padrão que uma string FlyQL não consegue conter, como um padrão que termina com uma barra invertida.
- **Referência para agentes de IA: o erro de parse de colunas errno 2** (`invalid character`, onde um nome de coluna deve começar) agora está na lista de erros, com a dica de que `*` não existe.

Correções de bugs:

- **StarRocks: o `ilike` resultava em SQL que o StarRocks recusa** (Python, JavaScript, Go). O gerador escrevia `ILIKE`, que o StarRocks não tem: `level ilike 'err%'` falhava com um erro de sintaxe. O gerador agora escreve `lower(level) LIKE lower('err%')`, a mesma forma que o `not ilike` já tinha. Isso se aplica a uma coluna simples, a um caminho JSON, a uma chave de map, a um índice de array, a um campo de struct e a uma coluna aninhada.
- **Os matchers: `%` e `_` não correspondiam a uma quebra de linha** (Python, JavaScript, Go). Para o valor `two\nlines`, `message like '%line%'` era falso nos matchers e verdadeiro no ClickHouse, no PostgreSQL e no StarRocks. Os curingas agora correspondem a todos os caracteres, como em SQL. Uma mensagem de log com mais de uma linha, como um stack trace, é o caso comum.
- **Matchers em Python e JavaScript: uma barra invertida antes de um caractere que não é `%` nem `_` era removida do padrão.** `path like 'C:\dir%'` correspondia a `C:dir` e não correspondia a `C:\dir\file`. Uma barra invertida dessas agora é uma barra invertida literal, como no matcher em Go e nos geradores SQL. `\%` e `\_` são um `%` e um `_` literais, como antes.

Mudanças de comportamento:

- **`like`, `not like`, `ilike` e `not ilike` nos matchers podem dar um resultado diferente para um valor com uma quebra de linha**, porque `%` e `_` agora correspondem a ela. O resultado agora é o mesmo do SQL gerado.
- **Nos matchers em Python e JavaScript, um padrão com uma barra invertida antes de um caractere que não é `%` nem `_` agora precisa dessa barra invertida no valor.**
- **O `diagnose` pode reportar um erro para uma consulta que antes não resultava em nenhum diagnóstico**: uma comparação de uma coluna `int` ou `float` com uma string que não é um número. Um anfitrião que para em um diagnóstico de severidade `error` agora para uma consulta dessas antes que o banco de dados o faça.
- **O SQL de `ilike` para o StarRocks tem uma forma diferente** (`lower(...) LIKE lower(...)`). As linhas que ele seleciona são as linhas que o `ILIKE` deveria selecionar.

## 2026.12.06
Versão: **2.1.0**

Uma referência para agentes de IA, um construtor de chaves, nomes de colunas entre aspas em uma lista de colunas, intervalos de erro no parser de lista de colunas e as correções de uma auditoria de segurança das três implementações. Duas correções adicionam limites que podem rejeitar uma consulta que antes era aceita: um máximo de 512 condições em uma consulta e uma duração máxima de 999,999,999 segundos. Veja as mudanças de comportamento abaixo.

Correções de segurança:

- **Go: uma consulta que começa com `|` derrubava o processo.** `Parse("|n")`, `|n=1` e `|n in [1]` causavam um panic, sem nenhum erro. Uma chave sem nome antes de um transformador agora resulta no erro de parse `empty key` (errno 60) nas três linguagens, também em formas que Python e JavaScript aceitavam antes, como `|n in [1]`.
- **Injeção de SQL por um objeto `Duration`** (Python, JavaScript). Um anfitrião que criava um `Duration` a partir de dados externos, ou vinculava um como parâmetro, podia colocar texto no intervalo SQL: o valor `0 SECOND) OR TRUE --` alterava o filtro nos três dialetos. Um `Duration` agora aceita apenas um inteiro com magnitude de 999,999,999 ou menos e uma das unidades `s`, `m`, `h`, `d`, `w`. O construtor, a vinculação de parâmetros e os geradores fazem essa verificação, cada um por sua conta, então um objeto alterado não consegue entrar no SQL. O Go tem a mesma verificação (`ValidateDuration`).
- **Geradores em Python: o operador de uma árvore alterada entrava no SQL sem verificação** (ClickHouse, StarRocks). Em uma comparação com `now()` ou `ago()`, o texto do operador era escrito antes da validação dele, então uma árvore com o operador `IS NOT NULL OR TRUE --` resultava em `ts IS NOT NULL OR TRUE -- now()`. O parser não produz uma árvore assim; um anfitrião que constrói ou altera uma árvore a partir de dados externos poderia produzir. Os três geradores em Python agora validam o operador antes de todos os ramos, como JavaScript e Go já faziam.
- **Uma consulta plana e longa esgotava a pilha.** `n=1 or n=1 or ...` não tem parênteses, então o limite de profundidade não se aplicava, mas a árvore dela tem um nível para cada condição. Com 1,000 condições, o Python lançava `RecursionError` na geração de SQL, no `diagnose`, na vinculação de parâmetros e na correspondência; o JavaScript falhava da mesma forma com mais condições, e a geração de SQL em Go alocava memória em proporção ao quadrado da quantidade. O parser de consultas agora aceita no máximo 512 condições em uma consulta (errno 79, `maximum number of conditions exceeded`). Veja as mudanças de comportamento abaixo.
- **Editor JavaScript: uma sugestão podia alterar a consulta.** O editor colocava na consulta o nome de uma chave descoberta ou de uma coluna exatamente como ele era. Um nome vindo dos dados, como `x="x" or active`, ou `x, name as stolen` no editor de colunas, virava sintaxe de consulta quando o usuário aceitava a sugestão. O editor agora coloca um nome desses entre aspas. O rótulo que o usuário vê não muda.
- **JavaScript: nomes de `Object.prototype` passavam pela verificação de schema e correspondiam a registros.** O `diagnose` não reportava o erro `unknown column` para `constructor` nem para um nome aninhado como `data.constructor`, e `match('constructor', {})` e `match('data.constructor', {data: {}})` eram verdadeiros. O schema e o matcher agora leem apenas propriedades próprias. Um campo real com um nome desses funciona como antes.
- **Injeção no ClickHouse por um alias de `SELECT`** (Python, JavaScript, Go). O alias era colocado entre crases e apenas uma crase embutida era duplicada. O ClickHouse também interpreta um escape com barra invertida dentro de um identificador entre crases, então uma barra invertida antes da crase de fechamento mantinha o identificador aberto e o texto depois dela virava SQL: `` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` executava a subconsulta. Uma barra invertida agora é duplicada, em um alias e em um nome de coluna vindo do anfitrião. Se usuários não confiáveis podem escrever a lista de colunas e você gera SQL para ClickHouse, atualize.

Novos recursos:

- **Referência para agentes de IA** (Python, JavaScript, Go). Um texto curto que descreve a sintaxe do FlyQL e os códigos de erro, gerado a partir das mesmas fontes que os parsers, para uso em um prompt. O site da documentação também o disponibiliza como `llms.txt` e `llms-full.txt`.
- **Construtor de chaves: `format_key(segments)` e `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). Eles constroem o texto de uma chave a partir dos segmentos dela e adicionam aspas e escapes apenas onde o parser precisa, então `parse_key(format_key(segments))` devolve os mesmos segmentos. Veja [Construir uma Chave a partir de Segmentos](/pt-br/syntax/nested-keys/#construir-uma-chave-a-partir-de-segmentos).
- **Segmentos entre aspas em uma lista de colunas** (Python, JavaScript, Go). Um nome de coluna aceita as mesmas aspas que uma chave em um filtro: `labels."my key"`, `data.'a.b'.c as x`. Uma aspa que não é fechada resulta no novo errno 19, `invalid column name`.
- **Intervalo no `ParserError` da lista de colunas** (`range` em Python e JavaScript, `Range` em Go). Ele informa a posição do erro em code points, a mesma unidade do intervalo de um erro de parse de consulta.
- **Intervalos de segmentos em uma coluna parseada** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). Os validadores os usam, então um diagnóstico sobre um segmento de um nome de coluna aponta para esse segmento também quando o nome tem aspas ou caracteres não ASCII.
- **Go: `transformers.NewRegistry()`** retorna um registro vazio, para um anfitrião que não permite nenhum transformador ou permite apenas os seus próprios. Um `Registry` de valor zero agora é seguro para uso. Veja [Transformadores Customizados](/pt-br/advanced/custom-transformers/#registro-vazio).

Correções de bugs:

- **Um `|` dentro de um segmento de chave entre aspas iniciava um transformador.** `'a|b' = 1` e `parse_key("'a|b'")` falhavam. O `|` agora faz parte do segmento.
- **Uma aspa depois de uma barra invertida escapada não fechava uma chave entre aspas.** `'a\\' = 1` falhava, porque o parser lia `\'` como uma aspa escapada. O editor JavaScript tinha a mesma falha.
- **O alias padrão do `SELECT` era cortado em um `|` dentro de um segmento entre aspas** (ClickHouse, PostgreSQL, StarRocks), então `m.'a|b'` e `m.'a|c'` recebiam o mesmo alias.
- **Os geradores SQL aceitavam como índice de array um texto que não é um número**, com resultados diferentes em cada linguagem. O JavaScript lia `tags.'1; DROP'` e `tags.1e3` como o índice 1, e um número muito longo resultava em SQL inválido; o Python aceitava `1_0` e dígitos de outros sistemas de escrita; as três liam `tags.-1` como um índice negativo. Um índice de array agora tem de 1 a 9 dígitos ASCII nas três linguagens, no `WHERE` e no `SELECT`. Qualquer outro texto é um erro.
- **Os geradores em JavaScript liam `constructor`, `toString` e outros nomes de `Object.prototype` como colunas.** O `SELECT` resultava em SQL como `Object`. Esses nomes agora resultam em `unknown column`, no `SELECT` e em um filtro, como em Python e Go.
- **PostgreSQL e StarRocks: os caracteres BEL e VT mudavam em um valor string.** Os geradores os escreviam como `\a` e `\v`. O PostgreSQL não tem esses escapes e lê as letras `a` e `v`. Os caracteres agora entram no literal como são, assim como o form feed no StarRocks. `sql_string_literal` recebeu a mesma correção.
- **StarRocks: uma `"` em um segmento entre aspas de um caminho em uma string JSON alterava o caminho.** `js.'a"."b'` lia a chave `a` e depois a chave `b`. Um segmento desses agora é um erro, porque a forma entre aspas de um caminho JSON do StarRocks não tem escape para aspas duplas.
- **Python: uma chave JSON com uma quebra de linha no final passava pela verificação de chave** (ClickHouse, StarRocks). Agora é um erro, como em JavaScript e Go.
- **Go, PostgreSQL: `j.007` era lido como o índice JSON 7.** Agora é um erro, como em JavaScript e Python: um índice JSON não tem zeros à esquerda.
- **O teste truthy ignorava o tipo que um transformador retorna** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). `name|len` resultava em `length(name) != ''`, uma comparação de um número com uma string, e `message|split('.')` comparava um array com `''`. O teste agora usa o tipo de saída do último transformador: `!= 0` para um número, `IS NOT NULL` para um array. `not name|len` recebeu a mesma correção.
- **PostgreSQL: uma comparação de um valor JSON transformado usava a guarda de tipo errada.** `data.x|len > 1` resultava em `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`: a guarda vinha do número no lado direito, então a condição era falsa para toda string, e `not (data.x|len > 1)` era verdadeiro para toda linha. A guarda agora vem do tipo de entrada do primeiro transformador (`'string'` para `len`), e o valor transformado não tem cast.
- **Uma comparação de um valor aninhado com `null` resultava em `= NULL`** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks), que não é verdadeiro para nenhuma linha. `data.x = null`, `tags.k != null` e o mesmo para um índice de array ou um campo de struct agora resultam em um teste de null, por exemplo `"data"->>'x' IS NULL` no PostgreSQL e `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` no ClickHouse. Como nos matchers, `= null` é verdadeiro para um valor null e para um valor ausente.
- **Os matchers convertiam um valor ausente em texto antes de um transformador** (Python, JavaScript, Go). Para um registro sem `field`, `field|upper = 'NONE'` era verdadeiro em Python e `field|upper = 'NULL'` em JavaScript, e `field|len` era truthy. Um transformador aplicado a um valor null ou ausente agora resulta em null, como em SQL: `field|len` é falso, e `field|upper = null` é verdadeiro. Um transformador customizado não recebe um valor null.
- **Matcher em Go: um caminho dentro de um array nativo era lido como um valor ausente.** Para o registro `{"arr": ["public", "secret"]}`, `arr.0="public"` era falso e `not (arr.0="public")` era verdadeiro. Python, JavaScript e SQL davam o oposto. Um array vindo de uma string JSON funcionava; um `[]any` nativo agora também funciona.
- **Os matchers aceitavam como índice de array um texto que não é um número.** O JavaScript lia `arr.1junk` e `arr.1e0` como o índice 1; o Python aceitava um sinal, espaços e `_`; o Go aceitava um sinal. Os matchers agora usam a regra dos geradores SQL: de 1 a 9 dígitos ASCII. Qualquer outro texto é lido como um valor ausente.
- **Uma duração muito grande resultava em um intervalo errado.** Em Go, `ago(2635249153387078803w)` dava a volta e virava um número diferente na conversão para segundos. Python e JavaScript escreviam o número no SQL e o banco de dados falhava. Um número de duração acima de 999,999,999 agora é o erro de parse `invalid duration value` (errno 73) nas três linguagens. Uma duração de mais de 999,999,999 segundos no total, como `ago(999999999w)`, também é um erro de parse (errno 73): o PostgreSQL retornava um erro de valor fora do intervalo para ela.
- **Editor JavaScript: uma falha da verificação de schema aparecia como "sem problemas".** O editor capturava a exceção e não mostrava nenhum diagnóstico. Agora ele mostra um diagnóstico de erro com o código `invalid_ast`.

Mudanças de comportamento:

- **Uma consulta pode ter no máximo 512 condições.** Uma consulta com mais condições resulta no errno 79. Um anfitrião pode alterar o limite em uma instância de `Parser` (`max_conditions`, `maxConditions`, `MaxConditions`); zero ou menos o remove. Para muitos valores de uma mesma chave, use uma lista (`id in [1, 2, 3]`), que é uma única condição. Veja [Limites do parser](/pt-br/advanced/errors/#limites-do-parser).
- **Uma duração pode ser de no máximo 999,999,999 segundos** (aproximadamente 31 anos), no total para uma chamada de `ago()`. O número de cada unidade também pode ser no máximo 999,999,999. `Duration` em Python e JavaScript lança um erro para um valor que não é um inteiro, para um valor maior e para uma unidade desconhecida.
- **Uma chave sem nome é um erro de parse**: `|upper = 1`, `|n in [1]`.
- **As posições do parser de lista de colunas do JavaScript** agora são offsets em code points, a mesma unidade usada em Python e Go. Nada muda para entrada sem caracteres fora do Plano Multilíngue Básico, como um emoji.
- **O `name` de uma coluna parseada é o texto de origem.** Para um nome com aspas ou escapes, ele os mantém (`labels."my key"`); os `segments` guardam os valores decodificados. Nomes sem aspas não mudam.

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
