---
title: 更新日志
---

## 2026.12.30
版本：**3.0.0**

面向仪表板的参数：整个列表、花括号中的名称、带引号的字符串中的模板、作为值的列、表示“不过滤”的值，以及列列表中的参数。编辑器会补全并检查名称。一些此前被接受的查询现在会报错，其中最重要的是不带引号且不是列的单词。参见下文的行为变更。

新功能：

- **不带引号的日期字面量**（Python、JavaScript、Go）：`day > 2026-01-31`、`ts >= 2026-01-31T10:20:30Z`。字面量类型是 `date`，结果与带引号的文本相同。此前，这样的值是列引用，验证器会报错。编辑器和 `highlight()` 用类 `flyql-date` 显示日期，其颜色为 `--flyql-date-color`。参见[日期](/zh/syntax/dates/)。
- **代表整个列表的参数**（Python、JavaScript、Go）：`status in $codes` 和 `status not in $codes`。值是列表，结果与字面量列表相同。参见[参数](/zh/syntax/parameters/#整个列表)。
- **花括号：`${name}`** 与 `$name` 相同。未闭合的花括号会给出新的 errno 80，即 `unclosed parameter brace`。
- **列出查询的参数**：Python 和 JavaScript 中为 `parameters(node)`，Go 中为 `Parameters(node)`。结果包含每次使用的名称、所在位置类别和范围，例如可用于为每个参数显示一个输入框。
- **一个选项，可接受查询未使用的值**：Python 中为 `allow_unused`，JavaScript 中为 `allowUnused`，Go 中为 `AllowUnused`。默认仍会报错，和以前一样。在 Go 中，这些选项位于新函数 `BindParamsWithOptions` 中。
- **带引号的字符串中的模板**，通过 `interpolate` 选项启用：`host like '${env}-%'`。值会按操作符进行转义，因此在正则表达式和 `like` 模式中它始终是文本。修饰符以自己的方式写入值，例如宿主注册名为 `csv` 的修饰符之后的 `${hosts:csv}`；`raw` 是唯一的内置修饰符。默认情况下，带引号的字符串仍是文本。参见[字符串模板](/zh/syntax/parameters/#字符串模板)。
- **`ColumnRef`**：表示列名的参数值。`price > $limit` 配合 `ColumnRef("min_price")` 会比较两个列。字符串值始终是字符串。
- **`Unset`**：表示“不过滤”的参数值。该条件会被移除，就像查询中没有它一样，对 `!=`、`not in` 和 `not` 也是如此。参见 [Unset](/zh/syntax/parameters/#unset)。
- **列列表中的参数**：`tags|split($sep)`、`host as h|href($base)`。columns 包有自己的 `parameters` 和 `bindParams`（`bind_params`、`BindParams`），选项相同。新的 errno 为 20 和 21。
- **校验器诊断 `unknown_parameter`**（Python、JavaScript、Go），严重级别为 `warning`，针对宿主未定义的参数。只有当宿主向 `diagnose` 提供名称列表时，才会进行这项检查：Python 和 JavaScript 中为 `parameters`，Go 中为 `Parameters`。
- **编辑器**：在 `$` 和 `${` 之后补全参数名，在列表中以及函数、转换器和渲染器的参数中也是如此。新选项 `interpolate` 为带引号的字符串中的 `${name}` 增加补全、高亮和诊断，`modifiers` 则提供 `${name:` 之后的名称。Vue 和 React 组件具有 props `parameters`、`interpolate` 和 `modifiers`。`highlight()` 和 `tokenize()` 也接受 `interpolate`。

Bug 修复：

- **`not (not a = 1)` 曾被读作 `not a = 1`**（Python、JavaScript、Go），因此过滤器会找到相反的行。现在它与 `a = 1` 相同。
- **ClickHouse：带 `Z` 或偏移量的日期时间会导致数据库报错**，发生在 `DateTime` 或 `DateTime64` 列上，带引号时也是如此。生成器现在写入 `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`。
- **转换器参数中的参数占位符没有被绑定**（Python、JavaScript、Go）。`tags|split($sep)` 会按文本 `$sep` 分割，而 `bindParams` 会给出错误 `unused parameter: sep`。
- **对于带有 `values` 允许列表的列，`diagnose` 会对参数给出 `value_not_allowed`。**
- **生成器拒绝只含列引用的列表**，当列不是文本时：`count in [status]` 会给出类型不匹配。
- **Go 和 JavaScript：列表中带引号元素的范围不包含其引号。** 现在会包含引号，与 Python 中相同。
- **Go 把 `$00` 接受为位置参数。** 现在它会报错，与 Python 和 JavaScript 中相同。
- **`)` 之前的键错误会丢失**（Python、JavaScript、Go）：`(a||upper = 1)` 会被读作键为空的条件。现在这是一个错误。
- **匹配器和 `diagnose` 没有检查嵌套列的 `values` 允许列表**（Python、JavaScript、Go）。`user.role = 'bad'` 现在是错误，与 SQL 生成器中相同。
- **对于日期列和包含列的列表，匹配器给出错误的结果**（Python、JavaScript、Go）：`day in [other_day]` 不匹配相等的日期，而 `not in` 却匹配。
- **Go 接受编号非常大的位置参数**，而 Python 对数千位数字给出 `ValueError`。现在两者都给出 `unbound parameter: $1`，与 JavaScript 相同。
- **包含数千个段的路径需要平方级的处理时间**，涉及 SQL 生成器，以及匹配器中比较的右侧（Python、JavaScript、Go）。现在处理时间是线性的。
- **类型转换链会生成非常大的 SQL**（Python、JavaScript、Go）。`a|float|float|float|float|float|float = 0` 会为 PostgreSQL 生成 353 KB 的 SQL。如果链的 SQL 中该列出现超过 `100` 次，现在是错误；一条语句的转换器生成超过 `1000000` 个字符的 SQL 也是错误。
- **Go：`*big.Int` 值在 SQL 生成器中会报错**，`[]*big.Int` 列表中的 null 会使程序崩溃。现在两者都能正常工作。
- **Go：SQL 生成器的内存用量会随过滤器长度的平方增长。** 现在为线性增长。
- **序列化的 schema 会丢失嵌套列名的大小写**（Python、JavaScript、Go）：`Name` 会变成 `name`。
- **编辑器：在 `a = $` 之后补全不显示参数，并且 `getQueryStatus()` 认为 `a = $x` 不完整。**

行为变更：

- **不带引号且不是 schema 中列的值，现在会给出错误 `unknown column`**，适用于 SQL 生成器和带 schema 的匹配器（Python、JavaScript、Go）。此前，它会变成字符串且没有任何警告：`level = error` 与 `level = 'error'` 相同。不带引号的模式也是如此：`host like web%`。请把这样的值放在引号中。不带 schema 的匹配器没有变化。
- **在带 schema 的匹配器中，如果右侧的列在记录中不存在，则为 null**，与它的比较不会匹配，与 SQL 中相同。此前，列名会被当作字符串使用。在这样的比较前加 `not` 会使其为真。
- **在转换器或渲染器的参数中，不带引号的 `$` 会开始一个参数占位符。** `split($)` 现在会报错，而 `split($x)` 需要一个值。请把文本放在引号中：`split('$')`。
- **Vue 和 React 组件：`parameters` 的默认值是 `null`，而不是空数组。** 空数组现在表示没有任何已知名称，因此每个参数都会得到警告。
- **AST 中不带引号的日期的值类型现在是 `date`，而不是 `column`。** 读取 AST 的程序必须能识别这个新类型。
- **参数名只能包含 ASCII 字母、ASCII 数字和 `_`**，Python 和 Go 现在也是如此。此前，这两种语言接受任何文字的字母，例如 `$имя`。现在，这样的名称会给出错误 `invalid character in parameter name`（errno 5），与 JavaScript 中相同。
- **一次 bind 有限制**（Python、JavaScript、Go）：列表参数最多 `100000` 个元素，值的字符串最多 `10000000` 个字符。查询每使用一次某个值，就计算一次。
- **schema 中的列名现在区分大小写**（Python、JavaScript、Go），与 SQL 生成器一直以来的行为相同。`Host` 和 `host` 是不同的列，嵌套列也是如此。如果 schema 中只有 `host`，`Host = 'x'` 现在会在 `diagnose` 和编辑器中得到 `unknown column`。以前，仅大小写不同的两个名称会变成一个列，其中一个的 `values` 列表可能会丢失。编辑器在过滤补全项时仍然忽略大小写。
- **一个键或列最多可以有 100 个转换器**（Python、JavaScript、Go）。超过时，过滤器中为 errno 81，列列表中为 errno 22。宿主可以在创建解析器时修改该限制：选项 `max_transformers`、`maxTransformers`、`MaxTransformers`。参见[解析器限制](/zh/advanced/errors/#解析器限制)。
- **Go：模块路径现在是 `github.com/iamtelescope/flyql/golang/v3`。** Go 要求版本 3 的模块在路径中带有 `/v3` 后缀。请运行 `go get github.com/iamtelescope/flyql/golang/v3`，并在每个导入中加上 `/v3`，例如 `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`。包名和 API 不变。

## 2026.12.28
版本：**2.3.0**

针对文本值的类型转换，用于列表达式的序列化器，以及校验器中更多的检查。其中两项变更可能使现有查询得到新的诊断。参见下文的行为变更。

新功能：

- **类型转换 `int` 和 `float`**（Python、JavaScript、Go），别名为 `toint` 和 `tofloat`。像 `Map(String, String)` 这样的 map 列保存的是文本，因此 `log_attributes.status >= 500` 是把文本与数字进行比较。现在 `log_attributes.status|int >= 500` 比较的是数字。不是数字的值会得到 null，不会使查询中止。`int` 不做舍入：`500.5` 得到 null。`nan` 和 `inf` 得到 null。比较不会匹配 null，`!=` 和 `not in` 也是如此，而 `status|int = null` 会匹配缺失的值或不是数字的值。这些规则在 ClickHouse、PostgreSQL、StarRocks 和内存匹配器中都相同。参见[转换器](/zh/syntax/transformers/#类型转换)。
- **map 列的值类型和校验器诊断 `number_for_text_value`**（Python、JavaScript、Go），严重级别为 `error`。宿主可以设置 `map` 列的值的类型：Go 中为 `ValueType`，Python 中为 `value_type`，JavaScript 中为 `valueType`。当它为 `string` 时，`diagnose` 会对与该 map 的值比较的数字给出该诊断，并且消息会指出该用哪个转换：`the values of 'attributes' are text; write attributes.status|int to compare as a number`。未设置时，没有任何变化。
- **校验器诊断 `invalid_regex`**（Python、JavaScript、Go），严重级别为 `error`，针对无法编译为 RE2 正则表达式的 `~` 或 `!~` 模式。Go 会做这项检查，除非宿主设置了 `SkipRegexCheck`。Python 在安装了 `[re2]` extra 时做这项检查，除非宿主传入 `check_regex=False`。JavaScript 在宿主向 `diagnose` 提供 `regexEngine` 选项时做这项检查。
- **`diagnose` 的一个选项，可使 `invalid_datetime_literal` 成为错误**：Go 中为 `StrictDatetimeLiterals`，Python 中为 `strict_datetime_literals`，JavaScript 中为 `strictDatetimeLiterals`。默认仍是警告，和以前一样。
- **列序列化器**（Python、JavaScript、Go）：Python 和 JavaScript 中为 `serialize(columns)`，Go 中为 `columns.Serialize(cols)`。它是列解析器的逆操作，供构建或修改列表达式的程序使用。名称段在需要时会加上引号，字符串参数会放在引号中。
- **面向 AI 智能体的参考文档**：示例遵循宿主的转换器注册表，因此文本不会展示宿主没有的转换器。宿主可以为列部分提供第二个注册表。
- **编辑器**：一个转换器可以是另一个转换器的别名（JavaScript 中为 `aliasOf`）。只有当已输入的文本仅与该别名相符时，编辑器才会建议该别名。

Bug 修复：

- **生成器拒绝带有转换器的键上的 `in` 列表**（Python、JavaScript、Go），当值的类型不是列的类型时：`message|len in [1, 2]` 会报错。现在只有对不带转换器的键，才会按列检查该列表。

行为变更：

- **`diagnose` 现在会按转换器链的输出类型检查字符串字面量。** `message|len = 'abc'` 给出 `invalid_number_literal`；此前带有转换器的键不做检查。
- **`diagnose` 可能对此前没有任何诊断的查询给出 `invalid_regex`**，在 Go 中默认如此，在 Python 中则是在安装了 `re2` 时。遇到严重级别为 `error` 的诊断就停止的宿主，现在会先于数据库拦下这样的查询。
- **编辑器会为每个键显示 `int` 和 `float`**，因为它们接受任何类型的输入。

## 2026.12.18
版本：**2.2.0**

修复 StarRocks 上的 `ilike`，内存匹配器与 SQL 生成器采用同一套 `like` 规则，JavaScript 中公开的 `LIKE` 匹配器，以及针对不是数字的字符串新增的校验器诊断。其中三项变更可能改变现有查询的结果或 `diagnose` 的结果。参见下文的行为变更。

新功能：

- **校验器诊断 `invalid_number_literal`**（Python、JavaScript、Go），严重级别为 `error`。当列类型为 `int` 或 `float` 时，`diagnose` 会对不是数字的字符串字面量给出该诊断：`status = 'abc'`、`ratio >= 'high'`、`status in [1, 'two']`。数据库无法把这样的值转换为列的类型，因此此前查询会在数据库中失败。是数字的字符串（例如 `'5'` 或 `'-1.5'`）是有效的。涉及的操作符为 `=`、`!=`、`>`、`>=`、`<`、`<=`、`in` 和 `not in`。带有转换器的键不做检查。
- **`compileLike(pattern, ignoreCase)` 和 `matchLike(compiled, value, maxSteps)`** 从 `flyql/matcher` 导出（JavaScript）。宿主无需已解析的查询，就可以用 `LIKE` 模式匹配字符串，规则和工作量上限都与匹配器相同。它们还接受 FlyQL 字符串无法容纳的模式，例如以反斜杠结尾的模式。
- **面向 AI 智能体的参考文档：列列表解析错误 errno 2**（`invalid character`，出现在列名必须开始的位置）现在已列入错误列表，并附有 `*` 不存在的提示。

Bug 修复：

- **StarRocks：`ilike` 会得到 StarRocks 拒绝的 SQL**（Python、JavaScript、Go）。生成器此前写入 `ILIKE`，而 StarRocks 没有它：`level ilike 'err%'` 会因语法错误而失败。现在生成器写入 `lower(level) LIKE lower('err%')`，与 `not ilike` 原有的形式相同。这适用于普通列、JSON 路径、map 键、数组索引、struct 字段和嵌套列。
- **匹配器：`%` 和 `_` 不匹配换行符**（Python、JavaScript、Go）。对于值 `two\nlines`，`message like '%line%'` 在匹配器中为 false，在 ClickHouse、PostgreSQL 和 StarRocks 中为 true。现在通配符匹配所有字符，与 SQL 中相同。常见的情况是多于一行的日志消息，例如堆栈跟踪。
- **Python 和 JavaScript 匹配器：不是 `%` 或 `_` 的字符之前的反斜杠会从模式中被移除。** `path like 'C:\dir%'` 会匹配 `C:dir`，而不匹配 `C:\dir\file`。现在这样的反斜杠是字面的反斜杠，与 Go 匹配器和 SQL 生成器一致。`\%` 和 `\_` 仍是字面的 `%` 和 `_`，和以前一样。

行为变更：

- **匹配器中的 `like`、`not like`、`ilike` 和 `not ilike` 对带有换行符的值可能得到不同的结果**，因为 `%` 和 `_` 现在会匹配换行符。现在结果与所生成 SQL 的结果相同。
- **在 Python 和 JavaScript 匹配器中，如果模式中不是 `%` 或 `_` 的字符之前带有反斜杠，现在值中也必须有该反斜杠。**
- **`diagnose` 可能对此前没有任何诊断的查询给出错误**：把 `int` 或 `float` 列与不是数字的字符串进行比较。遇到严重级别为 `error` 的诊断就停止的宿主，现在会先于数据库拦下这样的查询。
- **StarRocks 的 `ilike` SQL 采用了不同的形式**（`lower(...) LIKE lower(...)`）。它选出的行就是 `ILIKE` 原本要选出的行。

## 2026.12.06
版本：**2.1.0**

面向 AI 智能体的参考文档、键构建器、列列表中带引号的列名、列列表解析器的错误范围，以及对三种实现进行安全审计后做出的修复。其中两项修复新增了限制，可能拒绝此前被接受的查询：一条查询最多 512 个条件，时长最大为 999,999,999 秒。参见下文的行为变更。

安全修复：

- **Go：以 `|` 开头的查询会使进程终止。** `Parse("|n")`、`|n=1` 和 `|n in [1]` 会引发 panic，而不返回错误。现在，转换器之前没有名称的键在三种语言中都会得到解析错误 `empty key`（errno 60），Python 和 JavaScript 此前接受的形式（例如 `|n in [1]`）也是如此。
- **通过 `Duration` 对象进行的 SQL 注入**（Python、JavaScript）。如果宿主用外部数据创建 `Duration`，或者把它作为参数绑定，就可能把文本放入 SQL 的时间间隔中：值 `0 SECOND) OR TRUE --` 会在三种方言中改变过滤条件。现在 `Duration` 只接受绝对值不超过 999,999,999 的整数，以及 `s`、`m`、`h`、`d`、`w` 中的一个单位。构造函数、参数绑定和生成器各自都执行这项检查，因此被修改过的对象无法进入 SQL。Go 有同样的检查（`ValidateDuration`）。
- **Python 生成器：被修改过的树中的操作符未经检查就进入了 SQL**（ClickHouse、StarRocks）。对于与 `now()` 或 `ago()` 的比较，操作符文本在校验之前就被写入，因此操作符为 `IS NOT NULL OR TRUE --` 的树会得到 `ts IS NOT NULL OR TRUE -- now()`。解析器不会生成这样的树；但根据外部数据构建或修改树的宿主可能生成。现在三个 Python 生成器都会在所有分支之前校验操作符，与 JavaScript 和 Go 原有的行为一致。
- **较长的扁平查询会耗尽栈空间。** `n=1 or n=1 or ...` 没有括号，因此深度限制不起作用，但它的树中每个条件都占一层。条件达到 1,000 个时，Python 会在 SQL 生成、`diagnose`、参数绑定和匹配中抛出 `RecursionError`；JavaScript 在条件更多时以同样的方式失败，而 Go 的 SQL 生成所分配的内存与条件数量的平方成正比。现在查询解析器在一条查询中最多接受 512 个条件（errno 79，`maximum number of conditions exceeded`）。参见下文的行为变更。
- **JavaScript 编辑器：建议可能改变查询。** 编辑器此前把发现的键或列的名称原样放入查询。来自数据的名称，例如 `x="x" or active`，或者列编辑器中的 `x, name as stolen`，在用户接受建议时会变成查询语法。现在编辑器会给这样的名称加上引号。用户看到的标签不变。
- **JavaScript：`Object.prototype` 上的名称能通过 schema 检查并匹配记录。** `diagnose` 对 `constructor` 或 `data.constructor` 这样的嵌套名称不报告 `unknown column` 错误，`match('constructor', {})` 和 `match('data.constructor', {data: {}})` 的结果为 true。现在 schema 和匹配器只读取自有属性。确实以此为名的字段和以前一样工作。
- **通过 `SELECT` 别名进行的 ClickHouse 注入**（Python、JavaScript、Go）。别名此前被放在反引号内，并且只把其中的反引号写成两个。ClickHouse 在反引号标识符内还会识别反斜杠转义，因此结束反引号之前的反斜杠会使标识符保持未结束状态，其后的文本变成了 SQL：`` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` 会执行其中的子查询。现在，别名以及来自宿主的列名中的反斜杠都会被写成两个。如果不可信的用户可以编写列列表，并且你生成 ClickHouse SQL，请升级。

新功能：

- **面向 AI 智能体的参考文档**（Python、JavaScript、Go）。一段简短的文本，描述 FlyQL 语法和错误代码，与解析器出自相同的来源，可用于提示词中。文档站点也以 `llms.txt` 和 `llms-full.txt` 的形式提供它。
- **键构建器：`format_key(segments)` 和 `format_key_segment(segment)`**（Python）、**`formatKey` / `formatKeySegment`**（JavaScript）、**`FormatKey` / `FormatKeySegment`**（Go）。它们根据键的各个片段构建键的文本，并且只在解析器需要的地方添加引号和转义，因此 `parse_key(format_key(segments))` 会得到相同的片段。参见[由片段构建键](/zh/syntax/nested-keys/#由片段构建键)。
- **列列表中带引号的片段**（Python、JavaScript、Go）。列名接受的引号与过滤条件中的键相同：`labels."my key"`、`data.'a.b'.c as x`。未闭合的引号会得到新增的 errno 19，`invalid column name`。
- **列列表 `ParserError` 上的范围**（Python 和 JavaScript 中为 `range`，Go 中为 `Range`）。它以码点为单位给出错误的位置，与查询解析错误的范围单位相同。
- **已解析列上的片段范围**（`segment_ranges`、`segmentRanges`、`SegmentRanges`）。校验器会使用它们，因此针对列名中某一个片段的诊断会指向该片段，即使名称带有引号或非 ASCII 字符也是如此。
- **Go：`transformers.NewRegistry()`** 返回一个空注册器，供不允许任何转换器或只允许自有转换器的宿主使用。零值的 `Registry` 现在可以安全使用。参见[自定义转换器](/zh/advanced/custom-transformers/#空注册器)。

Bug 修复：

- **带引号的键片段内的 `|` 会开始一个转换器。** `'a|b' = 1` 和 `parse_key("'a|b'")` 会失败。现在 `|` 是该片段的一部分。
- **转义反斜杠之后的引号不会结束带引号的键。** `'a\\' = 1` 会失败，因为解析器把 `\'` 读成了转义的引号。JavaScript 编辑器存在同样的缺陷。
- **默认的 `SELECT` 别名在带引号片段内的 `|` 处被截断**（ClickHouse、PostgreSQL、StarRocks），因此 `m.'a|b'` 和 `m.'a|c'` 得到相同的别名。
- **SQL 生成器把不是数字的文本接受为数组索引**，并且各语言的结果不同。JavaScript 把 `tags.'1; DROP'` 和 `tags.1e3` 读成索引 1，非常长的数字则会得到无效的 SQL；Python 接受 `1_0` 和其他文字的数字；三种语言都把 `tags.-1` 读成负数索引。现在在三种语言中，无论是 `WHERE` 还是 `SELECT`，数组索引都是 1 到 9 位 ASCII 数字。其他所有文本都是错误。
- **JavaScript 生成器把 `constructor`、`toString` 以及 `Object.prototype` 上的其他名称读成了列。** `SELECT` 会得到 `Object` 这样的 SQL。现在这些名称在 `SELECT` 和过滤条件中都会得到 `unknown column`，与 Python 和 Go 一致。
- **PostgreSQL 和 StarRocks：字符串值中的 BEL 和 VT 字符会被改变。** 生成器此前把它们写成 `\a` 和 `\v`。PostgreSQL 没有这样的转义，会把它们读成字母 `a` 和 `v`。现在这些字符会原样进入字面量，StarRocks 的换页符也是如此。`sql_string_literal` 采用了同样的修复。
- **StarRocks：JSON 字符串路径的带引号片段中的 `"` 会改变路径。** `js.'a"."b'` 会先读取键 `a`，再读取键 `b`。现在这样的片段是错误，因为 StarRocks JSON 路径的带引号形式没有双引号的转义。
- **Python：末尾带有换行符的 JSON 键能通过键检查**（ClickHouse、StarRocks）。现在它是错误，与 JavaScript 和 Go 一致。
- **Go、PostgreSQL：`j.007` 被读成 JSON 索引 7。** 现在它是错误，与 JavaScript 和 Python 一致：JSON 索引没有前导零。
- **真值检查忽略了转换器返回的类型**（Python、JavaScript、Go；ClickHouse、PostgreSQL、StarRocks）。`name|len` 会得到 `length(name) != ''`，即数字与字符串的比较，而 `message|split('.')` 会把数组与 `''` 比较。现在该检查使用最后一个转换器的输出类型：数字为 `!= 0`，数组为 `IS NOT NULL`。`not name|len` 采用了同样的修复。
- **PostgreSQL：对经过转换的 JSON 值进行比较时使用了错误的类型守卫。** `data.x|len > 1` 会得到 `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`：守卫来自右侧的数字，因此该条件对每个字符串都为 false，而 `not (data.x|len > 1)` 对每一行都为 true。现在守卫来自第一个转换器的输入类型（`len` 为 `'string'`），并且经过转换的值不带类型转换。
- **嵌套值与 `null` 的比较会得到 `= NULL`**（Python、JavaScript、Go；ClickHouse、PostgreSQL、StarRocks），它对任何行都不为 true。现在 `data.x = null`、`tags.k != null` 以及对数组索引或 struct 字段的同类比较都会得到 null 检查，例如 PostgreSQL 中的 `"data"->>'x' IS NULL` 和 ClickHouse 中的 `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)`。与匹配器中一样，`= null` 对 null 值和缺失的值都为 true。
- **匹配器在应用转换器之前把缺失的值变成了文本**（Python、JavaScript、Go）。对于没有 `field` 的记录，`field|upper = 'NONE'` 在 Python 中为 true，`field|upper = 'NULL'` 在 JavaScript 中为 true，并且 `field|len` 为真值。现在对 null 或缺失的值应用转换器会得到 null，与 SQL 中相同：`field|len` 为 false，`field|upper = null` 为 true。自定义转换器不会收到 null 值。
- **Go 匹配器：进入原生数组的路径被读成缺失的值。** 对于记录 `{"arr": ["public", "secret"]}`，`arr.0="public"` 为 false，`not (arr.0="public")` 为 true。Python、JavaScript 和 SQL 给出相反的结果。来自 JSON 字符串的数组此前可以正常工作；现在原生的 `[]any` 也可以。
- **匹配器把不是数字的文本接受为数组索引。** JavaScript 把 `arr.1junk` 和 `arr.1e0` 读成索引 1；Python 接受符号、空格和 `_`；Go 接受符号。现在匹配器使用 SQL 生成器的规则：1 到 9 位 ASCII 数字。其他所有文本都被读成缺失的值。
- **非常大的时长会得到错误的时间间隔。** 在 Go 中，`ago(2635249153387078803w)` 在转换为秒时溢出并回绕成了另一个数字。Python 和 JavaScript 则把该数字写入 SQL，数据库执行失败。现在大于 999,999,999 的时长数字在三种语言中都是解析错误 `invalid duration value`（errno 73）。总计超过 999,999,999 秒的时长（例如 `ago(999999999w)`）同样是解析错误（errno 73）：此前 PostgreSQL 会对它报告范围错误。
- **JavaScript 编辑器：schema 检查失败时显示为“没有问题”。** 编辑器此前捕获了异常，却不显示任何诊断。现在它会显示一条代码为 `invalid_ast` 的错误诊断。

行为变更：

- **一条查询最多可以有 512 个条件。** 条件更多的查询会得到 errno 79。宿主可以在 `Parser` 实例上修改该限制（`max_conditions`、`maxConditions`、`MaxConditions`）；零或更小的值会取消它。如果一个键有多个值，请使用列表（`id in [1, 2, 3]`），它只算一个条件。参见[解析器限制](/zh/advanced/errors/#解析器限制)。
- **时长最大为 999,999,999 秒**（约 31 年），这是一次 `ago()` 调用的总计。每个单位的数字同样最大为 999,999,999。对于不是整数的值、更大的值以及未知的单位，Python 和 JavaScript 中的 `Duration` 会抛出错误。
- **没有名称的键是解析错误**：`|upper = 1`、`|n in [1]`。
- **JavaScript 列列表解析器的位置**现在是码点偏移量，与 Python 和 Go 中的单位相同。对于不含基本多文种平面之外字符（例如表情符号）的输入，没有任何变化。
- **已解析列的 `name` 是源文本。** 对于带有引号或转义的名称，它会保留它们（`labels."my key"`）；`segments` 中保存的是解码后的值。不带引号的名称不变。

## 2026.11.27
版本：**2.0.0**

对三种实现进行审查后做出的六项安全修复，SQL 生成器中的嵌套列，所有语言均支持在不带引号的名称中使用任意文字的字母，以及 Go 解析器中的 Unicode 修复。这是一个主版本：JavaScript 匹配器中的两项变更可能破坏现有代码，并且 Go 模块有了新的导入路径。参见下文的行为变更。

安全修复：

- **通过 `split()` 分隔符进行的 PostgreSQL 注入**（Python、JavaScript、Go）。分隔符此前在普通的 `'...'` 字面量中用 `\'` 转义。PostgreSQL 只在 `E'...'` 字面量中识别反斜杠转义，于是这个引号结束了字符串，分隔符的剩余部分变成了 SQL：`message|split("'))) OR TRUE --") has "x"` 会移除该过滤条件周围的其他条件。现在分隔符统一经过一个能感知方言的编码器处理，当值需要转义时，它会为 PostgreSQL 输出 `E'...'`。生成片段外层的括号并不能防止这一问题。
- **通过带引号的 struct 路径片段进行的 StarRocks 注入**（Python、JavaScript、Go）。`STRUCT` 路径的各字段此前未经转义就拼接在一对反引号内，因此带引号片段中的反引号会结束标识符：`` profile."role` = 0) OR TRUE -- " = 0 ``。现在每个字段都单独加引号，其中的反引号会被写成两个，所有操作符和 `SELECT` 均是如此。
- **JavaScript 的 `LIKE` / `ILIKE` 可能阻塞事件循环。** 匹配器此前把模式编译为 `RegExp`，含有大量 `%` 通配符的模式在一个 41 个字符的值上会无限制地回溯。现在 `LIKE` 有了自己的匹配器，它不会回溯。它在每个 `%` 处拆分模式，并从左到右依次搜索各个部分，因此工作量与值的长度加上模式的长度成线性关系：用 100 KB 的模式匹配 100 KB 的值只需几毫秒。有一类模式可能需要更多的工作量，新增的工作量上限会将其中止，参见下文的 `maxLikeSteps`。结果与之前相同，包括 `ILIKE` 的大小写规则。
- **Go 解析器每读入一个字符就复制一次 token。** 较长的字面量、键、列表值、参数名或转换器参数会使解析器分配的内存与其长度的平方成正比（40,000 字节的字面量需要 874 MB）。现在解析器把每个 token 收集到缓冲区中；同样的字面量只分配 12 MB。Go 列列表解析器在列名、别名、转换器或渲染器名称及其参数上存在同样的缺陷（40,000 字节的别名需要 822 MB），并且采用了同样的修复。
- **Python 解析器处理较长的 token 时工作量呈平方增长。** 查询解析器、键解析器和列列表解析器此前把每个字符追加到一个字符串属性上，而 CPython 每次都会复制整个字符串。解析一个 400,000 个字符的值需要 4.4 秒，解析一个 1.6 MB 的值需要一分钟以上。现在这些解析器把每个 token 收集到列表中；400,000 个字符的值只需 0.35 秒。
- **JavaScript 的正则（`~`、`!~`）可能阻塞事件循环。** 匹配器此前使用内置的 `RegExp`，而它会回溯：像 `(a+)+$` 这样的模式在一个 41 个字符的值上无法执行完毕。现在匹配器没有默认的正则引擎。宿主通过新增的 `regexEngine` 选项选择一个引擎，并且不会静默回退到 `RegExp`。参见下文的行为变更。

如果不可信的用户可以编写查询，那么当你生成 PostgreSQL SQL 且 `split` 转换器可用时，当你为含有 `STRUCT` 列的 schema 生成 StarRocks SQL 时，当你使用 JavaScript 匹配器时，或者当你在 Go 或 Python 中解析查询或列列表且未限制其长度时，请升级。

新功能：

- **SQL 生成器中的嵌套列**（Python、JavaScript、Go；ClickHouse、PostgreSQL、StarRocks）。生成器的列可以有子列，每个子列都有自己的类型、SQL 表达式和允许的值。这样，像 `subject.kind` 这样的键在 `WHERE`、`SELECT` 以及值一侧的列引用中都会解析为列 `subject` 的子列 `kind`。此前，生成器只根据第一个键片段查找列，并把其余所有片段都当作该列内部的路径。schema 桥接会把子列带给校验器和编辑器。扁平的列的行为与以前相同。参见[嵌套列](/zh/sql/#嵌套列)。
- **`to_flyql_schema(columns)`**，位于三个 Python 方言包（`flyql.generators.clickhouse`、`.postgresql`、`.starrocks`）中。文档中提到了这个函数，但 Python 此前并没有它；Go 和 JavaScript 则已有。
- **所有语言均支持在不带引号的名称中使用任意文字的字母和数字。** Python 和 Go 此前已经接受 `имя = 'алиса'`；JavaScript 只接受 ASCII，因此编辑器会把后端能够执行的查询标记为错误。现在 JavaScript 的查询解析器、列列表解析器、校验器和编辑器使用同一条规则：任意文字的字母或十进制数字，以及 `_`、`-`、`:`、`/`、`@`。其他字符和以前一样需要加引号。参见[键名中的字符](/zh/syntax/nested-keys/#键名中的字符)。
- **`sql_string_literal(dialect, value)`**（Python）、**`sqlStringLiteral`**（JavaScript）、**`SQLStringLiteral`**（Go），从 transformers 包导出。自定义转换器必须对它放入 SQL 的每个字符串参数使用该函数。参见[自定义转换器](/zh/advanced/custom-transformers/#安全性)。
- **`quoteIdentifier(name)`** 从 `flyql/generators/starrocks` 导出（JavaScript）。
- **`match()` 和 `Evaluator` 的 `regexEngine` 选项**（JavaScript）。它接受一个 RE2 实现，例如 `re2js` 包中的 `RE2JS`（推荐：线性时间，并且与 Python 和 Go 匹配器的正则方言相同）、一个工厂函数，或者 `'native'`。FlyQL 不依赖任何 RE2 包。参见 [JavaScript 正则引擎](/zh/syntax/pattern-matching/#javascript-正则引擎)。
- **`match()` 和 `Evaluator` 的 `maxLikeSteps` 选项**（JavaScript），以及导出的常量 `DEFAULT_MAX_LIKE_STEPS`（10,000,000）。它是一次 `like` / `ilike` 比较的工作量上限。零或更小的值会取消该上限。参见 [JavaScript LIKE 工作量上限](/zh/syntax/pattern-matching/#javascript-like-工作量上限)。

Bug 修复：

- **Go 会把键中的非 ASCII 字符变成乱码。** 键解析器把多字节字符的每个字节都当成一个独立的字符，因此 `msg."é"` 得到的片段是 `Ã©`。受影响的有键片段、转义字符和转换器参数。Go 列列表解析器在别名和转换器参数上存在同样的缺陷（`message as имя` 得到 `ÐÐÑ`），并且会拒绝某些非 ASCII 列名。
- **含有非 ASCII 字符的键内部的范围。** 在 Go 中，非 ASCII 字符之后的键片段和转换器的范围是字节偏移量与码点偏移量相加的结果，因此诊断指向的位置过于偏右。JavaScript 对基本多文种平面之外的字符（例如表情符号）存在同样的缺陷。现在所有范围都是码点偏移量。
- **Python 和 Go 的 ClickHouse 生成器没有为非 ASCII 列名加引号**，而 ClickHouse 会拒绝这样的名称。现在该名称会用反引号包裹，与 JavaScript 生成器原有的行为一致。
- **对于值一侧的非 ASCII 列引用，校验器会报告 `invalid_column_value`**，例如 `name = имя`。现在这项检查接受的字母与解析器相同。
- **Python 会对非常长的数字抛出 `ValueError`。** 位数超过 4,300 的位置参数（例如 `$1`）或时长（例如 `ago(1h)`）会使 `parse()` 抛出 CPython 整数转换限制的 `ValueError`，而它并不是 FlyQL 错误。现在较长的参数索引可以正常解析，较长的时长数字则会得到解析器错误 `invalid duration value`。
- **JavaScript 编辑器：** 对于名称为非 ASCII 的列，其尚未输入完整的子字段（`данные.го`）在用户输入过程中不再被标记为未知列。

行为变更：

- **Go：模块路径现在是 `github.com/iamtelescope/flyql/golang/v2`。** Go 要求版本 2 的模块在路径中带有 `/v2` 后缀。请运行 `go get github.com/iamtelescope/flyql/golang/v2`，并在每个导入中加上 `/v2`，例如 `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`。包名和 API 不变。
- **JavaScript 匹配器：`~` 和 `!~` 需要 `regexEngine`。** 没有它时，这两个操作符会抛出 `FlyqlError`，其错误码为新增的 `regex_engine_missing`。要保留原有行为，请传入 `{ regexEngine: 'native' }`。要安全地处理来自用户的模式，请传入一个 RE2 引擎；RE2 会拒绝含有反向引用或前瞻的模式，与 Python 和 Go 的行为一致。其他所有操作符（包括 `like` 和 `ilike`）不受影响。
- **JavaScript 匹配器：`like` 和 `ilike` 有工作量上限。** 位于两个 `%` 之间、混合了字面文本和 `_` 的模式部分（例如 `%a_b%`），当其文本在值中多次出现时，所需的工作量可能超过线性。在一次这样的搜索中进行了 10,000,000 次字符比较之后，匹配器会抛出 `FlyqlError`，其错误码为新增的 `like_work_limit_exceeded`。常见的模式和值远远达不到该上限，不含这种部分的模式则永远不受限制。要取消该上限，请传入 `{ maxLikeSteps: 0 }`。
- **Go 列列表解析器的位置**现在是码点偏移量，与查询解析器的单位相同。对于 ASCII 输入没有任何变化。对于非 ASCII 输入，错误位置和范围不再是字节偏移量。
- **Go 和 Python：** 解析器最多保留键值操作符的 64 个字符。更长的一串操作符字符本来就一定是错误；现在 `unknown operator` 消息显示其前 64 个字符。
- **已修复情形下生成的 SQL** 会发生变化：PostgreSQL 上含有引号或反斜杠的 `split` 分隔符、StarRocks 上含有反引号的 struct 字段名，以及 Python 和 Go 中 ClickHouse 上的非 ASCII 列名。

文档：

- [自定义转换器](/zh/advanced/custom-transformers/#安全性)此前称转换器的 SQL 方法永远不会接收到用户输入。这是错误的：它的参数来自查询文本。该章节现在说明了如何对这些参数进行编码。
- 新增章节：[键名中的字符](/zh/syntax/nested-keys/#键名中的字符)、[StarRocks](/zh/sql/starrocks/#struct-列) 中的 struct 列，以及 [ClickHouse](/zh/sql/clickhouse/) 中的标识符引号规则。
- [模式匹配](/zh/syntax/pattern-matching/)和安全策略说明了 JavaScript 的 `LIKE` 匹配器、它的工作量上限以及正则引擎选项。
- 更正了文档与代码不一致之处。[自定义转换器](/zh/advanced/custom-transformers/)此前使用了并不存在的 `TransformerType`：该类型是 `Type`，转换器有一个 `description` 成员，并且 Go 示例现在可以编译。[列类型](/zh/advanced/column-types/)列出 13 个值，其中包括 `DateTime`。编辑器的 `debounceMs` 的默认值是 150 ms。[AST](/zh/advanced/ast/) 中的列表示例显示的是 `valuesTypes`。

## 2026.08.25
版本：**1.4.0**

为嵌入宿主浮层内的编辑器，提供了对建议面板落点的控制。

新功能：

- **`--flyql-panel-z-index`**（默认 `100`）。面板的层叠位置此前是写死的数值，宿主浮层若层级高于它，就只能通过针对 `.flyql-panel` 写规则来解决冲突。抽屉与模态框通常远高于 100，这会让面板完全不可见，而编辑器仍照常工作——查询仍会被解析，建议仍会被计算，但什么都看不到。
- **`FlyqlEditor` 与 `FlyqlColumns` 的 `panelContainer` 属性**（默认 `body`），两个包均支持。接受选择器或元素；面板会挂载到那里而非 `document.body`，并继承该元素的层叠上下文，因此无需再计算 z-index。无法解析的目标会回退到 `body`，且每次打开面板时都会重新解析目标，因此晚于编辑器挂载的宿主浮层同样能被识别。
- **挂载节点上的 `data-flyql-panel` 属性**，让在外部 `mousedown` 时关闭浮层的宿主无需依赖内部类名即可识别面板。设置了 `panelContainer` 时，面板是浮层的后代，完全不需要这项检查。

对现有用户没有任何变化：面板仍挂载到 `document.body`，层叠值仍为 100。

## 2026.08.25
版本：**1.3.0**

用于将编辑器嵌入宿主设计系统的接入点：单行模式、清除按钮，以及此前写死在代码里的盒模型尺寸。

新功能：

- **`FlyqlEditor` 与 `FlyqlColumns` 的 `multiline` 属性**（默认 `true`），两个包均支持。设为 `false` 时字段保持单行：Shift+Enter 不再插入换行，通过粘贴、拖放或输入法进入的换行会被合并为空格，长查询横向滚动而不换行。
- **`hasClear` 与 `clearButtonLabel` 属性**（默认 `false` 与 `'Clear'`）。位于字段末端的清除按钮，仅在字段有值时渲染。点击后会沿常规的值变更路径清空字段——建议面板关闭、诊断消失，与手动删除完全一致——并把焦点交还给输入框。
- **新增主题变量** `--flyql-border-radius`、`--flyql-padding-block`、`--flyql-label-font-weight` 与 `--flyql-border-hover`，分别对应圆角半径、垂直内边距、标签字重与悬停边框。默认值均与当前一致，因此在宿主设置它们之前不会有任何变化。参见[主题](/zh/editor/theming/)。

Bug 修复：

- **起始间距不再随滚动消失。** 它原本位于输入框的 `padding-inline-start`，而横向滚动容器的内边距只在滚动位置 0 处存在，因此滚动后的查询会钻到标签下方。现在左右两侧间距都由不滚动的 `.flyql-<root>__container` 承担。
- **高亮层在滚动到尽头时不再落后于光标。** 高亮层上的 `width: 100%` 覆盖了它的 `right` 偏移——在绝对定位的盒子上 `width` 优先于 `right`——导致两个文本层的滚动范围不一致。
- **`Home` 与 `End` 会移动视图，而不只是光标。** 两者都在 `preventDefault()` 之后设置选区，这会抑制浏览器自身的滚动到可视区行为，因此在可滚动的查询中光标会跑出屏幕，按键看起来毫无反应。

文档：

- `submit` 事件与键盘快捷键表写的是 Shift+Enter；但组件一直是在 Ctrl/Cmd+Enter 时触发它。已在全部 11 个语言版本中更正，并同时记录了 Shift+Enter 的实际行为。

直接覆盖 `.flyql-<root>__input` 内边距的宿主应重新检查：渲染结果不变，但水平内边距已移到容器上。

## 2026.08.23
版本：**1.2.0**

编辑器组件在现有图标旁新增了文本标签，位于字段左侧的插槽中。参见[编辑器组件](/zh/editor/#标签与图标)。

新功能：

- **`FlyqlEditor` 与 `FlyqlColumns` 的 `label` 属性**，Vue 与 React 两个包均支持。标签渲染在字段内、查询文本之前；过长的标签会在字段宽度一半处以省略号截断，而不会挤压输入框。点击标签会聚焦输入框，文本标签同时成为输入框的可访问名称。Vue 还提供 `label` 插槽以放置更丰富的内容。
- **Vue 中 `icon` 现在是属性**，此前仅有插槽。它接受字符串（按文本渲染）、组件，或 `false` 以移除内置图标；`icon` 插槽仍优先于属性。React 中现有的 `icon` 渲染属性同样接受 `false`。

行为变更：

- **图标与标签共用新的 flex 前缀元素。** `.flyql-<root>__icon` 不再使用绝对定位——它位于 `.flyql-<root>__prefix` 内，输入框的左内边距也不再为其预留空间。自行定位该图标的样式表需要更新；仅重新映射 `--flyql-*` 变量的覆盖不受影响。
- **`--flyql-code-font-family` 的默认值改为真实的字体栈**——`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`——取代原先的裸 `monospace`。后者在各浏览器中解析为不同字体（macOS 上 Chrome 为 Menlo，Safari 为 Courier），从而改变图标与标签对齐所依据的度量。如需保持旧行为，请显式设置该变量。
- **内置放大镜图标在 viewBox 中下移了一个单位**，使其圆环（而非圆环加手柄）相对文本居中。

新增主题变量——`--flyql-label-color`、`--flyql-line-height`、`--flyql-prefix-gap`、`--flyql-icon-offset` 与 `--flyql-label-offset`——分别暴露标签颜色、输入行框、图标/标签/文本之间的间距，以及两处视觉对齐微调。参见[主题](/zh/editor/theming/)。

## 2026.08.14
版本：**1.1.1**

Bug 修复：

- **PostgreSQL 生成器中 JSON 路径上的布尔比较。** JSON 路径上的裸布尔字面量（`jsonb_column.enabled = true`）会落入默认的文本比较，生成无效的 SQL（`text = boolean`）；而带引号的布尔值（`= 'true'`）受 `jsonb_typeof = 'string'` 保护条件限制，针对 JSON 布尔值会悄悄地匹配不到任何内容。裸布尔值现在会生成 `jsonb_typeof(...) = 'boolean'` 保护条件并附带 `::boolean` 类型转换，与数字的处理方式一致，在 Go、Python 和 JavaScript 中均是如此。

## 2026.08.12
版本：**1.1.0**

列上的 `values` 允许列表现在在 SQL 生成器、内存匹配器和校验器之间得到一致的强制执行——并且只在合理的地方执行。完整语义参见[值允许列表](/zh/syntax/values/#值允许列表)。

行为变更：

- **`in` / `not in` 列表会按允许列表进行校验。** 声明了允许列表的列上的每个列表元素都会在 SQL 生成期间被检查；不在允许列表中的元素现在会以 `unknown value` 失败，而不是悄悄地匹配零行。null 元素和列引用不受此限制。此前带有拼写错误的列表元素也能生成 SQL 的查询现在会被拒绝。
- **内存匹配器强制执行允许列表。** 当使用列声明了 `values` 的 schema 进行求值时，不在允许列表中的 `=` / `!=` 值或 `in` 列表元素会抛出 `unknown value`（此前它会静默求值，与生成器的行为不一致）。不带 schema 的求值不受影响。
- **新的校验器诊断 `value_not_allowed`。** 当相等性值或 in 列表元素落在列的允许列表之外时，`diagnose()` 现在会发出带位置信息的错误。方言到核心 schema 的桥接（`ToFlyQLSchema` / `toFlyQLSchema`）现在会携带 `values`，因此桥接后的 schema 也参与该诊断。

要为某一列停用强制执行，从 schema 中移除它的 `values` 列表即可。

Bug 修复：

- **`= null` 在声明了允许列表的列上可用。** null 是存在性谓词，不是域值：在具有 `values` 允许列表的列上，`col = null` / `col != null` 现在生成 `IS NULL` / `IS NOT NULL`，而不是以 `unknown value` 失败。
- **模式不再按允许列表检查。** 声明了允许列表的列上的 `like` / `ilike` / `~` / `!~` 模式会正常生成；此前任何未逐字出现在允许列表中的模式都会被拒绝，使得这类列上的模式匹配无法进行。
- **Go PostgreSQL 生成器在允许列表检查之前解析右侧列引用。** 声明了允许列表的列上的 `col = other_column` 现在在所有生成器上都生成列与列的比较；此前 Go PostgreSQL 生成器会以 `unknown value` 拒绝它，而 ClickHouse 和 StarRocks 则接受。

文档：

- 新增[值允许列表](/zh/syntax/values/#值允许列表)一节，以及关于三值逻辑的 [NOT IN 与 SQL NULL](/zh/syntax/lists/#not-in-与-sql-null) 说明，覆盖全部 11 个语言版本。

## 2026.07.21
版本：**1.0.2**

Bug 修复：

- **非 ASCII 输入的字符偏移量保持一致。** 解析器现在在全部三种语言中都按 Unicode 码点扫描输入（Go 以 `[]rune` 扫描，JavaScript 以 `Array.from(text)` 扫描），因此 `Range` 偏移量按每个字符前进一步，与字节宽度或 UTF-16 宽度无关。此前西里尔字母等多字节/辅助平面字符会使 Go、JavaScript 与 Python 移植版之间的偏移量失去同步。
- **`tokenize()` 的码点级 token 偏移量。** `tokenize()` 现在在每种语言中都以 Unicode 码点偏移量报告 `start`/`end`，对所有输入在 Python、Go 和 JavaScript 之间完全一致。此前对于非 ASCII（以及辅助平面）字符，Go 输出字节宽度的 token 区间，JavaScript 输出 UTF-16 码元宽度的区间，破坏了无间隙偏移量不变式。
- **有效的 PostgreSQL 字符串转义。** PostgreSQL 生成器现在对包含引号或换行符等反斜杠转义的值输出转义字符串字面量（`E'...'`）。在 `standard_conforming_strings`（默认设置）下，普通的 `'...'` 字面量会把反斜杠当作字面字符处理，可能产生无效的 SQL；无需转义的值仍渲染为普通的 `'...'`。

## 2026.05.08
版本：**1.0.0**

首次公开发布。
