# Changelog

All notable changes to FlyQL are documented here. The format mirrors the changelog on [docs.flyql.dev/changelog](https://docs.flyql.dev/changelog/).

FlyQL follows [Semantic Versioning](VERSIONING.md) starting with `1.0.0`. Versions `0.0.x` were pre-release development iterations and are not individually documented.

## 2026.12.30
Version: **3.0.0**

Parameters for dashboards: whole lists, names in braces, templates in quoted strings, columns as values, a value for "no filter", and parameters in column lists. The editor completes and checks the names. Some queries that were accepted before are now errors, the most important one is an unquoted word that is not a column. See the changes in behaviour below.

New features:

- **Date literals without quotes** (Python, JavaScript, Go): `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. The literal kind is `date`, and the result is the same as for the text in quotes. Before, such a value was a column reference, and the validator gave an error. The editor and `highlight()` show a date with the class `flyql-date`, and its color is `--flyql-date-color`. See [Dates](https://docs.flyql.dev/syntax/dates/).
- **A parameter as a whole list** (Python, JavaScript, Go): `status in $codes` and `status not in $codes`. The value is a list, and the result is the same as for a literal list. See [Parameters](https://docs.flyql.dev/syntax/parameters/#whole-lists).
- **Braces: `${name}`** is the same as `$name`. A brace that is not closed gives the new errno 80, `unclosed parameter brace`.
- **List the parameters of a query**: `parameters(node)` in Python and JavaScript, `Parameters(node)` in Go. The result has the name, the location and the range of each use, for example to show an input field for each parameter.
- **An option that accepts values that the query does not use**: `allow_unused` in Python, `allowUnused` in JavaScript, `AllowUnused` in Go. The default is an error, as before. In Go, the options are in the new function `BindParamsWithOptions`.
- **Templates in quoted strings** with the option `interpolate`: `host like '${env}-%'`. The value is escaped for the operator, so it is always text in a regular expression and in a `like` pattern. A modifier writes the value in its own way, for example `${hosts:csv}` after the host registers a modifier named `csv`; `raw` is the only built-in modifier. By default a quoted string stays text. See [String Templates](https://docs.flyql.dev/syntax/parameters/#string-templates).
- **`ColumnRef`**: a parameter value that is the name of a column. `price > $limit` with `ColumnRef("min_price")` compares two columns. A string value is always a string.
- **`Unset`**: a parameter value that says "no filter". The condition is removed, as if the query did not have it, also with `!=`, `not in` and `not`. See [Unset](https://docs.flyql.dev/syntax/parameters/#unset).
- **Parameters in column lists**: `tags|split($sep)`, `host as h|href($base)`. The columns package has its own `parameters` and `bindParams` (`bind_params`, `BindParams`), with the same options. The new errnos are 20 and 21.
- **Validator diagnostic `unknown_parameter`** (Python, JavaScript, Go), severity `warning`, for a parameter that the host does not define. The check runs only when the host gives the list of names to `diagnose`: `parameters` in Python and JavaScript, `Parameters` in Go.
- **Editor**: completion of parameter names after `$` and `${`, also in lists and in the arguments of functions, transformers and renderers. The new option `interpolate` adds completion, highlight and diagnostics of `${name}` in quoted strings, and `modifiers` gives the names after `${name:`. The Vue and React components have the props `parameters`, `interpolate` and `modifiers`. `highlight()` and `tokenize()` accept `interpolate` too.

Bug fixes:

- **`not (not a = 1)` was read as `not a = 1`** (Python, JavaScript, Go), so the filter found the opposite rows. It is now the same as `a = 1`.
- **ClickHouse: a datetime with `Z` or an offset gave an error of the database** on a `DateTime` or `DateTime64` column, also in quotes. The generators now write `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`.
- **A parameter in the argument of a transformer was not bound** (Python, JavaScript, Go). `tags|split($sep)` split by the text `$sep`, and `bindParams` gave the error `unused parameter: sep`.
- **`diagnose` gave `value_not_allowed` for a parameter** on a column with a `values` allowlist.
- **The generators refused a list with only column references** on a column that is not text: `count in [status]` gave a type mismatch.
- **Go and JavaScript: the range of a quoted element of a list did not have its quotes.** It now has them, as in Python.
- **Go accepted `$00` as a positional parameter.** It is now an error, as in Python and JavaScript.
- **An error in a key was lost before `)`** (Python, JavaScript, Go): `(a||upper = 1)` parsed as a condition with an empty key. It is now an error.
- **The matcher and `diagnose` did not check the `values` allowlist of a nested column** (Python, JavaScript, Go). `user.role = 'bad'` is now an error, as in the SQL generators.
- **The matcher gave a wrong result for a date column and a list with a column** (Python, JavaScript, Go): `day in [other_day]` had no match for equal dates, and `not in` had one.
- **Go accepted a positional parameter with a very large number**, and Python gave a `ValueError` for thousands of digits. Both now give `unbound parameter: $1`, as in JavaScript.
- **A path with thousands of segments took quadratic time** in the SQL generators, and on the right side of a comparison in the matcher (Python, JavaScript, Go). The time is now linear.
- **A chain of casts made very large SQL** (Python, JavaScript, Go). `a|float|float|float|float|float|float = 0` gave 353 KB of SQL for PostgreSQL. A chain that has the column in the SQL more than `100` times is now an error, and so are transformers that make more than `1000000` characters of SQL in one statement.
- **Go: a `*big.Int` value gave an error in the SQL generators**, and a null in a `[]*big.Int` list stopped the program. Both now work.
- **Go: a long filter used memory that grew with the square of its length** in the SQL generators. The growth is now linear.
- **A serialized schema lost the case of the names of nested columns** (Python, JavaScript, Go): the child `Name` became `name`.
- **Editor: completion after `a = $` did not show the parameters, and `getQueryStatus()` said that `a = $x` is not complete.**

Changes in behaviour:

- **An unquoted value that is not a column of the schema is now the error `unknown column`** in the SQL generators and in the matcher with a schema (Python, JavaScript, Go). Before, it became a string with no warning: `level = error` was the same as `level = 'error'`. The same is true for a pattern with no quotes: `host like web%`. Put such a value in quotes. A matcher with no schema does not change.
- **In a matcher with a schema, a column on the right side that the record does not have is null**, and a comparison with it has no match, as in SQL. Before, the name of the column was used as a string. `not` in front of such a comparison makes it true.
- **An unquoted `$` in the argument of a transformer or a renderer starts a parameter.** `split($)` is now an error, and `split($x)` needs a value. Put the text in quotes: `split('$')`.
- **Vue and React components: the default of `parameters` is `null`, not an empty array.** An empty array now means that no name is known, so each parameter gets a warning.
- **The value type of an unquoted date in the AST is `date`, not `column`.** A program that reads the AST must know this new kind.
- **The name of a parameter has only ASCII letters, ASCII digits and `_`**, also in Python and Go. Before, these two accepted letters of all scripts, such as `$имя`. Such a name is now the error `invalid character in parameter name`, errno 5, as in JavaScript.
- **One bind has limits** (Python, JavaScript, Go): `100000` items in list parameters and `10000000` characters in the strings of the values. A value counts each time the query uses it.
- **The names of columns are case-sensitive in the schema** (Python, JavaScript, Go), as they always were in the SQL generators. `Host` and `host` are different columns, also for nested columns. With only `host` in the schema, `Host = 'x'` is now `unknown column` in `diagnose` and in the editor. Before, two names that differ only in case became one column, and the `values` allowlist of one of them could be lost. The editor still ignores the case when it filters completions.
- **One key or column can have at most 100 transformers** (Python, JavaScript, Go). More gives errno 81 in a filter and errno 22 in a column list. A host can change the limit when it creates the parser: the capability `max_transformers`, `maxTransformers`, `MaxTransformers`. See [Parser limits](https://docs.flyql.dev/advanced/errors/#parser-limits).
- **Go: the module path is now `github.com/iamtelescope/flyql/golang/v3`.** Go requires the `/v3` suffix in the path of a version 3 module. Run `go get github.com/iamtelescope/flyql/golang/v3` and add `/v3` to each import, for example `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. The package names and the API do not change.

## 2026.12.28
Version: **2.3.0**

Type casts for values that are text, a serializer for columns expressions, and more checks in the validator. Two changes can give a new diagnostic for an existing query. See the changes in behaviour below.

New features:

- **Type casts `int` and `float`** (Python, JavaScript, Go), with the second names `toint` and `tofloat`. A map column such as `Map(String, String)` holds text, so `log_attributes.status >= 500` compared text with a number. Now `log_attributes.status|int >= 500` compares numbers. A value that is not a number gives null and does not stop the query. `int` does not round: `500.5` gives null. `nan` and `inf` give null. A comparison does not find null, also for `!=` and `not in`, and `status|int = null` finds a value that is missing or is not a number. The rules are the same in ClickHouse, PostgreSQL, StarRocks and the in-memory matcher. See [Transformers](https://docs.flyql.dev/syntax/transformers/#type-casts).
- **Value type of a map column and the validator diagnostic `number_for_text_value`** (Python, JavaScript, Go), severity `error`. The host can set the type of the values of a `map` column: `ValueType` in Go, `value_type` in Python, `valueType` in JavaScript. When it is `string`, `diagnose` gives the diagnostic for a number against a value of the map, and the message names the cast: `the values of 'attributes' are text; write attributes.status|int to compare as a number`. When it is not set, nothing changes.
- **Validator diagnostic `invalid_regex`** (Python, JavaScript, Go), severity `error`, for a `~` or `!~` pattern that does not compile as an RE2 regular expression. Go does the check unless the host sets `SkipRegexCheck`. Python does it when the `[re2]` extra is installed, unless the host passes `check_regex=False`. JavaScript does it when the host gives a `regexEngine` option to `diagnose`.
- **An option of `diagnose` that makes `invalid_datetime_literal` an error**: `StrictDatetimeLiterals` in Go, `strict_datetime_literals` in Python, `strictDatetimeLiterals` in JavaScript. The default is a warning, as before.
- **Columns serializer** (Python, JavaScript, Go): `serialize(columns)` in Python and JavaScript, `columns.Serialize(cols)` in Go. It is the inverse of the columns parser, for a program that builds or changes a columns expression. A name segment gets quotes when it needs them, and a string argument is put in quotes.
- **Reference for AI agents**: the examples follow the transformer registry of the host, so the text does not show a transformer that the host does not have. The host can give a second registry for the columns section.
- **Editor**: a transformer can be a second name for another one (`aliasOf` in JavaScript). The editor suggests a second name only when the typed text fits only that name.

Bug fixes:

- **The generators refused an `in` list on a key with a transformer** (Python, JavaScript, Go) when the type of the values was not the type of the column: `message|len in [1, 2]` was an error. The list is now checked against the column only for a key with no transformer.

Changes in behaviour:

- **`diagnose` now checks a string literal against the output type of a transformer chain.** `message|len = 'abc'` gives `invalid_number_literal`; before, a key with a transformer was not checked.
- **`diagnose` can give `invalid_regex` for a query that gave no diagnostic before**, in Go by default and in Python when `re2` is installed. A host that stops on a diagnostic of severity `error` now stops such a query before the database does.
- **The editor shows `int` and `float` for each key**, because they accept input of any type.

## 2026.12.18
Version: **2.2.0**

A fix for `ilike` on StarRocks, one set of `like` rules in the in-memory matchers and the SQL generators, a public `LIKE` matcher in JavaScript, and a new validator diagnostic for a string that is not a number. Three changes can change the result of an existing query or of `diagnose`. See the changes in behaviour below.

New features:

- **Validator diagnostic `invalid_number_literal`** (Python, JavaScript, Go), severity `error`. `diagnose` gives it for a string literal that is not a number when the column type is `int` or `float`: `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. A database cannot convert such a value to the type of the column, so the query failed at the database before. A string that is a number, such as `'5'` or `'-1.5'`, is valid. The operators are `=`, `!=`, `>`, `>=`, `<`, `<=`, `in` and `not in`. A key with a transformer is not checked.
- **`compileLike(pattern, ignoreCase)` and `matchLike(compiled, value, maxSteps)`** exported from `flyql/matcher` (JavaScript). A host can match a `LIKE` pattern against a string without a parsed query, with the same rules and the same work limit as the matcher. This also accepts a pattern that a FlyQL string cannot hold, such as a pattern that ends with a backslash.
- **Reference for AI agents: the columns parse error errno 2** (`invalid character`, where a column name must start) is now in the error list, with the hint that `*` does not exist.

Bug fixes:

- **StarRocks: `ilike` gave SQL that StarRocks refuses** (Python, JavaScript, Go). The generator wrote `ILIKE`, which StarRocks does not have: `level ilike 'err%'` failed with a syntax error. The generator now writes `lower(level) LIKE lower('err%')`, the same form that `not ilike` already had. This applies to a plain column, a JSON path, a map key, an array index, a struct field and a nested column.
- **The matchers: `%` and `_` did not match a line break** (Python, JavaScript, Go). For the value `two\nlines`, `message like '%line%'` was false in the matchers and true in ClickHouse, PostgreSQL and StarRocks. The wildcards now match all characters, as in SQL. A log message of more than one line, such as a stack trace, is the usual case.
- **Python and JavaScript matchers: a backslash before a character that is not `%` or `_` was removed from the pattern.** `path like 'C:\dir%'` matched `C:dir` and did not match `C:\dir\file`. Such a backslash is now a literal backslash, as in the Go matcher and in the SQL generators. `\%` and `\_` are a literal `%` and `_`, as before.

Changes in behaviour:

- **`like`, `not like`, `ilike` and `not ilike` in the matchers can give a different result for a value with a line break**, because `%` and `_` now match it. The result is now the same as the result of the generated SQL.
- **In the Python and JavaScript matchers, a pattern with a backslash before a character that is not `%` or `_` now needs that backslash in the value.**
- **`diagnose` can give an error for a query that gave no diagnostic before**: a comparison of an `int` or `float` column with a string that is not a number. A host that stops on a diagnostic of severity `error` now stops such a query before the database does.
- **StarRocks `ilike` SQL has a different form** (`lower(...) LIKE lower(...)`). The rows that it selects are the rows that `ILIKE` was intended to select.

## 2026.12.06
Version: **2.1.0**

A reference for AI agents, a key builder, quoted column names in a column list, error ranges for the column-list parser, and the fixes from a security audit of the three implementations. Two fixes add limits that can reject a query that was accepted before: a maximum of 512 conditions in one query, and a maximum duration of 999,999,999 seconds. See the changes in behaviour below.

Security fixes:

- **Go: a query that starts with `|` stopped the process.** `Parse("|n")`, `|n=1` and `|n in [1]` gave a panic and no error. A key with no name before a transformer now gives the parse error `empty key` (errno 60) in the three languages, also in forms that Python and JavaScript accepted before, such as `|n in [1]`.
- **SQL injection through a `Duration` object** (Python, JavaScript). A host that made a `Duration` from external data, or bound one as a parameter, could put text into the SQL interval: the value `0 SECOND) OR TRUE --` changed the filter in the three dialects. A `Duration` now accepts only an integer with a magnitude of 999,999,999 or less and one of the units `s`, `m`, `h`, `d`, `w`. The constructor, parameter binding and the generators each do this check, so a changed object cannot go into SQL. Go has the same check (`ValidateDuration`).
- **Python generators: the operator of a changed tree went into SQL without a check** (ClickHouse, StarRocks). For a comparison with `now()` or `ago()`, the operator text was written before its validation, so a tree with the operator `IS NOT NULL OR TRUE --` gave `ts IS NOT NULL OR TRUE -- now()`. The parser does not make such a tree; a host that builds or changes a tree from external data could. The three Python generators now validate the operator before all branches, as JavaScript and Go did.
- **A long flat query used all of the stack.** `n=1 or n=1 or ...` has no parentheses, so the depth limit did not apply, but its tree has one level for each condition. With 1,000 conditions Python raised `RecursionError` in SQL generation, `diagnose`, parameter binding and matching; JavaScript failed in the same way with more conditions, and Go SQL generation allocated memory in proportion to the square of the count. The query parser now accepts a maximum of 512 conditions in one query (errno 79, `maximum number of conditions exceeded`). See the changes in behaviour below.
- **JavaScript editor: a suggestion could change the query.** The editor put the name of a discovered key or of a column into the query as it was. A name from data such as `x="x" or active`, or `x, name as stolen` in the columns editor, became query syntax when the user accepted the suggestion. The editor now puts such a name in quotes. The label that the user sees does not change.
- **JavaScript: names of `Object.prototype` passed the schema check and matched records.** `diagnose` gave no `unknown column` error for `constructor` or for a nested name such as `data.constructor`, and `match('constructor', {})` and `match('data.constructor', {data: {}})` were true. The schema and the matcher now read own properties only. A real field with such a name works as before.
- **ClickHouse injection through a `SELECT` alias** (Python, JavaScript, Go). The alias was put in backticks and only an embedded backtick was doubled. ClickHouse also reads a backslash escape inside a backtick identifier, so a backslash before the closing backtick kept the identifier open and the text after it became SQL: `` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` ran the subquery. A backslash is now doubled, in an alias and in a column name from the host. If untrusted users can write the column list and you generate ClickHouse SQL, upgrade.

New features:

- **Reference for AI agents** (Python, JavaScript, Go). A short text that describes the FlyQL syntax and the error codes, made from the same sources as the parsers, for use in a prompt. The documentation site also serves it as `llms.txt` and `llms-full.txt`.
- **Key builder: `format_key(segments)` and `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). They build the text of a key from its segments and add quotes and escapes only where the parser needs them, so `parse_key(format_key(segments))` gives the same segments. See [Build a key from segments](https://docs.flyql.dev/syntax/nested-keys/#build-a-key-from-segments).
- **Quoted segments in a column list** (Python, JavaScript, Go). A column name accepts the same quotes as a key in a filter: `labels."my key"`, `data.'a.b'.c as x`. A quote that is not closed gives the new errno 19, `invalid column name`.
- **Range on the column-list `ParserError`** (`range` in Python and JavaScript, `Range` in Go). It gives the position of the error in code points, the same unit as the range of a query parse error.
- **Segment ranges on a parsed column** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). The validators use them, so a diagnostic for one segment of a column name points to that segment also when the name has quotes or non-ASCII characters.
- **Go: `transformers.NewRegistry()`** gives an empty registry, for a host that permits no transformers or only its own. A zero-value `Registry` is now safe to use. See [Custom Transformers](https://docs.flyql.dev/advanced/custom-transformers/#empty-registry).

Bug fixes:

- **A `|` inside a quoted key segment started a transformer.** `'a|b' = 1` and `parse_key("'a|b'")` failed. The `|` is now part of the segment.
- **A quote after an escaped backslash did not close a quoted key.** `'a\\' = 1` failed, because the parser read `\'` as an escaped quote. The JavaScript editor had the same fault.
- **The default `SELECT` alias was cut at a `|` inside a quoted segment** (ClickHouse, PostgreSQL, StarRocks), so `m.'a|b'` and `m.'a|c'` got the same alias.
- **The SQL generators accepted text that is not a number as an array index**, with different results in each language. JavaScript read `tags.'1; DROP'` and `tags.1e3` as index 1, and a very long number gave invalid SQL; Python accepted `1_0` and digits of other scripts; all three read `tags.-1` as a negative index. An array index is now 1 to 9 ASCII digits in the three languages, in `WHERE` and in `SELECT`. All other text is an error.
- **JavaScript generators read `constructor`, `toString` and other names of `Object.prototype` as columns.** `SELECT` gave SQL such as `Object`. These names now give `unknown column`, in `SELECT` and in a filter, as in Python and Go.
- **PostgreSQL and StarRocks: the BEL and VT characters changed in a string value.** The generators wrote them as `\a` and `\v`. PostgreSQL has no such escapes and reads the letters `a` and `v`. The characters now go into the literal as they are, also the form feed for StarRocks. `sql_string_literal` has the same fix.
- **StarRocks: a `"` in a quoted segment of a JSON-string path changed the path.** `js.'a"."b'` read the key `a`, then the key `b`. Such a segment is now an error, because the quoted form of a StarRocks JSON path has no escape for a double quote.
- **Python: a JSON key with a newline at its end passed the key check** (ClickHouse, StarRocks). It is now an error, as in JavaScript and Go.
- **Go, PostgreSQL: `j.007` was read as the JSON index 7.** It is now an error, as in JavaScript and Python: a JSON index has no leading zeros.
- **The truthy test ignored the type that a transformer returns** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). `name|len` gave `length(name) != ''`, a comparison of a number with a string, and `message|split('.')` compared an array with `''`. The test now uses the output type of the last transformer: `!= 0` for a number, `IS NOT NULL` for an array. `not name|len` has the same fix.
- **PostgreSQL: a comparison of a transformed JSON value used the wrong type guard.** `data.x|len > 1` gave `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`: the guard came from the number on the right side, so the condition was false for each string, and `not (data.x|len > 1)` was true for each row. The guard now comes from the input type of the first transformer (`'string'` for `len`), and the transformed value has no cast.
- **A comparison of a nested value with `null` gave `= NULL`** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks), which is not true for any row. `data.x = null`, `tags.k != null` and the same for an array index or a struct field now give a null test, for example `"data"->>'x' IS NULL` in PostgreSQL and `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` in ClickHouse. As in the matchers, `= null` is true for a null value and for a missing value.
- **The matchers made text from a missing value before a transformer** (Python, JavaScript, Go). For a record with no `field`, `field|upper = 'NONE'` was true in Python and `field|upper = 'NULL'` in JavaScript, and `field|len` was truthy. A transformer of a null or missing value now gives null, as in SQL: `field|len` is false, and `field|upper = null` is true. A custom transformer does not get a null value.
- **Go matcher: a path into a native array read as a missing value.** For the record `{"arr": ["public", "secret"]}`, `arr.0="public"` was false and `not (arr.0="public")` was true. Python, JavaScript and SQL gave the opposite. An array from a JSON string worked; a native `[]any` now works also.
- **The matchers accepted text that is not a number as an array index.** JavaScript read `arr.1junk` and `arr.1e0` as index 1; Python accepted a sign, spaces and `_`; Go accepted a sign. The matchers now use the rule of the SQL generators: 1 to 9 ASCII digits. All other text reads as a missing value.
- **A very large duration gave a wrong interval.** In Go, `ago(2635249153387078803w)` wrapped to a different number in the conversion to seconds. Python and JavaScript wrote the number into SQL and the database failed. A duration number above 999,999,999 is now the parse error `invalid duration value` (errno 73) in the three languages. A duration of more than 999,999,999 seconds in total, such as `ago(999999999w)`, is also a parse error (errno 73): PostgreSQL gave a range error for it.
- **JavaScript editor: a failure of the schema check showed as "no problems".** The editor caught the exception and showed no diagnostics. It now shows one error diagnostic with the code `invalid_ast`.

Changes in behaviour:

- **A query can have a maximum of 512 conditions.** A query with more gives errno 79. A host can change the limit on a `Parser` instance (`max_conditions`, `maxConditions`, `MaxConditions`); zero or less removes it. For many values of one key, use a list (`id in [1, 2, 3]`), which is one condition. See [Parser limits](https://docs.flyql.dev/advanced/errors/#parser-limits).
- **A duration can be 999,999,999 seconds at most** (approximately 31 years), in total for one `ago()` call. The number of each unit can also be 999,999,999 at most. `Duration` in Python and JavaScript raises an error for a value that is not an integer, for a larger value, and for an unknown unit.
- **A key with no name is a parse error**: `|upper = 1`, `|n in [1]`.
- **JavaScript column-list parser positions** are now code-point offsets, the same unit as in Python and Go. Nothing changes for input without characters outside the Basic Multilingual Plane, such as an emoji.
- **The `name` of a parsed column is the source text.** For a name with quotes or escapes it keeps them (`labels."my key"`); the `segments` hold the decoded values. Names without quotes do not change.

## 2026.11.27
Version: **2.0.0**

Six security fixes from a review of the three implementations, nested columns in the SQL generators, unquoted names with letters of any script in every language, and Unicode fixes in the Go parsers. This is a major version: two changes in the JavaScript matcher can break existing code, and the Go module has a new import path. See the changes in behaviour below.

Security fixes:

- **PostgreSQL injection through the `split()` delimiter** (Python, JavaScript, Go). The delimiter was escaped with `\'` inside a plain `'...'` literal. PostgreSQL reads a backslash escape only in an `E'...'` literal, so the quote closed the string and the rest of the delimiter became SQL: `message|split("'))) OR TRUE --") has "x"` removed the conditions around the filter. The delimiter now goes through one dialect-aware encoder, which emits `E'...'` for PostgreSQL when the value needs an escape. Parentheses around the generated fragment did not prevent this.
- **StarRocks injection through a quoted struct path segment** (Python, JavaScript, Go). The fields of a `STRUCT` path were joined inside backticks with no escape, so a backtick in a quoted segment closed the identifier: `` profile."role` = 0) OR TRUE -- " = 0 ``. Each field is now quoted separately and an embedded backtick is doubled, in all operators and in `SELECT`.
- **JavaScript `LIKE` / `ILIKE` could block the event loop.** The matcher compiled the pattern to a `RegExp`, and a pattern with many `%` wildcards backtracked without a limit on a 41-character value. `LIKE` now has its own matcher with no backtracking. It splits the pattern at each `%` and searches for the parts from left to right, so the work is linear in the length of the value plus the length of the pattern: a 100 KB pattern against a 100 KB value takes a few milliseconds. One kind of pattern can need more work, and a new work limit stops it, see `maxLikeSteps` below. The results are the same as before, including the case rules of `ILIKE`.
- **Go parser copied the token for each character.** A long literal, key, list value, parameter name, or transformer argument made the parser allocate memory in proportion to the square of its length (874 MB for a 40,000-byte literal). The parser now collects each token in a buffer; the same literal allocates 12 MB. The Go column-list parser had the same fault for a column name, an alias, a transformer or renderer name, and their arguments (822 MB for a 40,000-byte alias), and has the same fix.
- **Python parsers did quadratic work on a long token.** The query parser, the key parser, and the column-list parser added each character to a string attribute, and CPython copies the full string each time. A 400,000-character value took 4.4 seconds to parse, and a 1.6 MB value more than a minute. The parsers now collect each token in a list; the 400,000-character value takes 0.35 seconds.
- **JavaScript regex (`~`, `!~`) could block the event loop.** The matcher used the built-in `RegExp`, which backtracks: a pattern such as `(a+)+$` on a 41-character value did not finish. The matcher now has no default regex engine. The host selects one with the new `regexEngine` option, and there is no silent fallback to `RegExp`. See the changes in behaviour below.

If untrusted users can write queries, upgrade when you generate PostgreSQL SQL and the `split` transformer is available, when you generate StarRocks SQL for a schema with `STRUCT` columns, when you use the JavaScript matcher, or when you parse queries or column lists in Go or Python and do not limit their length.

New features:

- **Nested columns in the SQL generators** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). A generator column can have children, each with its own type, SQL expression, and allowed values. A key such as `subject.kind` then resolves to the child `kind` of the column `subject`, in `WHERE`, in `SELECT`, and in a column reference on the value side. Before, a generator found a column by the first key segment only and read all other segments as a path inside that column. The schema bridge carries the children to the validator and the editor. Flat columns behave as before. See [Nested Columns](https://docs.flyql.dev/sql/#nested-columns).
- **`to_flyql_schema(columns)`** in the three Python dialect packages (`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`). The documentation named this function, but Python did not have it; Go and JavaScript did.
- **Unquoted names with letters and digits of any script, in every language.** Python and Go already accepted `имя = 'алиса'`; JavaScript accepted ASCII only, so the editor marked as an error a query that the backend ran. The JavaScript query parser, column-list parser, validator, and editor now use the same rule: a letter or a decimal digit of any script, plus `_`, `-`, `:`, `/`, `@`. Other characters need quotes, as before. See [Characters in Key Names](https://docs.flyql.dev/syntax/nested-keys/#characters-in-key-names).
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go), exported from the transformers package. A custom transformer must use it for each string argument that it puts into SQL. See [Custom Transformers](https://docs.flyql.dev/advanced/custom-transformers/#security).
- **`quoteIdentifier(name)`** exported from `flyql/generators/starrocks` (JavaScript).
- **`regexEngine` option of `match()` and `Evaluator`** (JavaScript). It accepts an RE2 implementation such as `RE2JS` from the `re2js` package (recommended: linear time, and the same regex dialect as the Python and Go matchers), a factory function, or `'native'`. FlyQL has no dependency on an RE2 package. See [JavaScript Regex Engine](https://docs.flyql.dev/syntax/pattern-matching/#javascript-regex-engine).
- **`maxLikeSteps` option of `match()` and `Evaluator`** (JavaScript), and the exported constant `DEFAULT_MAX_LIKE_STEPS` (10,000,000). It is the work limit for one `like` / `ilike` comparison. Zero or less removes the limit. See [JavaScript LIKE Work Limit](https://docs.flyql.dev/syntax/pattern-matching/#javascript-like-work-limit).

Bug fixes:

- **Go garbled non-ASCII characters in keys.** The key parser turned each byte of a multi-byte character into its own character, so `msg."é"` gave the segment `Ã©`. Key segments, escaped characters, and transformer arguments are affected. The Go column-list parser had the same fault for aliases and transformer arguments (`message as имя` gave `ÐÐÑ`) and rejected some non-ASCII column names.
- **Ranges inside a key with non-ASCII characters.** In Go, the ranges of key segments and transformers after a non-ASCII character were byte offsets added to a code-point offset, so a diagnostic pointed too far to the right. JavaScript had the same fault for characters outside the Basic Multilingual Plane, such as an emoji. All ranges are now code-point offsets.
- **ClickHouse generator in Python and Go left a non-ASCII column name unquoted**, which ClickHouse rejects. The name is now put in backticks, as the JavaScript generator already did.
- **The validators reported `invalid_column_value` for a non-ASCII column reference** on the value side, such as `name = имя`. The check now accepts the same letters as the parser.
- **Python raised `ValueError` for a very long number.** A positional parameter such as `$1` or a duration such as `ago(1h)` with more than 4,300 digits made `parse()` raise the `ValueError` of CPython's integer conversion limit, which is not a FlyQL error. A long parameter index now parses, and a long duration number gives the parser error `invalid duration value`.
- **JavaScript editor:** a partly typed child of a column with a non-ASCII name (`данные.го`) is no longer marked as an unknown column while the user types.

Changes in behaviour:

- **Go: the module path is now `github.com/iamtelescope/flyql/golang/v2`.** Go requires the `/v2` suffix in the path of a version 2 module. Run `go get github.com/iamtelescope/flyql/golang/v2` and add `/v2` to each import, for example `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. The package names and the API do not change.
- **JavaScript matcher: `~` and `!~` need `regexEngine`.** Without it they throw a `FlyqlError` with the new code `regex_engine_missing`. To keep the old behaviour, pass `{ regexEngine: 'native' }`. To be safe with patterns from users, pass an RE2 engine; RE2 rejects a pattern with a backreference or a lookahead, as Python and Go do. All other operators, `like` and `ilike` included, are not affected.
- **JavaScript matcher: `like` and `ilike` have a work limit.** A pattern part that mixes literal text and `_` between two `%`, such as `%a_b%`, can need more than linear work when its text occurs many times in the value. After 10,000,000 character comparisons in one such search, the matcher throws a `FlyqlError` with the new code `like_work_limit_exceeded`. Usual patterns and values do not come near the limit, and a pattern without such a part is never limited. To remove the limit, pass `{ maxLikeSteps: 0 }`.
- **Go column-list parser positions** are now code-point offsets, the same unit as the query parser. Nothing changes for ASCII input. For non-ASCII input, the error positions and the ranges change from byte offsets.
- **Go and Python:** the parser keeps at most 64 characters of a key-value operator. A longer run of operator characters was always an error; the `unknown operator` message now shows the first 64 characters.
- **Generated SQL for the fixed cases** changes: a `split` delimiter with a quote or a backslash on PostgreSQL, a struct field name with a backtick on StarRocks, and a non-ASCII column name on ClickHouse in Python and Go.

Documentation:

- [Custom Transformers](https://docs.flyql.dev/advanced/custom-transformers/#security) said that a transformer's SQL method never receives user input. That was wrong: its arguments come from the query text. The section now describes how to encode them.
- New sections: [Characters in Key Names](https://docs.flyql.dev/syntax/nested-keys/#characters-in-key-names), struct columns in [StarRocks](https://docs.flyql.dev/sql/starrocks/#struct-columns), and identifier quoting in [ClickHouse](https://docs.flyql.dev/sql/clickhouse/).
- [Pattern Matching](https://docs.flyql.dev/syntax/pattern-matching/) and the security policy describe the JavaScript `LIKE` matcher, its work limit, and the regex engine option.
- Corrections where the documentation did not agree with the code. [Custom Transformers](https://docs.flyql.dev/advanced/custom-transformers/) used a `TransformerType` that does not exist: the type is `Type`, a transformer has a `description` member, and the Go example now compiles. [Column Types](https://docs.flyql.dev/advanced/column-types/) lists 13 values, with `DateTime`. The default of the editor's `debounceMs` is 150 ms. The list example in [AST](https://docs.flyql.dev/advanced/ast/) shows `valuesTypes`.

## 2026.08.25
Version: **1.4.0**

Control over where the suggestion panel lands in the page, for editors embedded inside a host overlay.

New features:

- **`--flyql-panel-z-index`** (default `100`). The panel's stacking position was a literal, so a host whose overlay outranked it could only fix the collision by writing a rule against `.flyql-panel`. Drawers and modals commonly sit well above 100, which hid the panel entirely while the editor kept working — the query still parsed, suggestions were still computed, but nothing was visible.
- **`panelContainer` prop on `FlyqlEditor` and `FlyqlColumns`** (default `body`), in both packages. Takes a selector or an element; the panel is portalled there instead of `document.body` and inherits that element's stacking context, so no z-index arithmetic is needed. A target that cannot be resolved falls back to `body`, and the target is re-resolved each time the panel opens, so a host overlay mounting after the editor is still picked up.
- **`data-flyql-panel` attribute** on the portalled node, so hosts that dismiss an overlay on outside-`mousedown` can recognise the panel without depending on an internal class name. With `panelContainer` set the panel is a descendant of the overlay and needs no such check at all.

Nothing changes for existing users: the panel still portals to `document.body` and still stacks at 100.

## 2026.08.25
Version: **1.3.0**

Hooks for embedding the editors inside a host design system: a single-line mode, a clear button, and the box metrics that were previously hard-coded.

New features:

- **`multiline` prop on `FlyqlEditor` and `FlyqlColumns`** (default `true`), in both packages. With `false` the field stays one line: Shift+Enter no longer inserts a break, newlines arriving by paste, drop or IME are collapsed to spaces, and long queries scroll sideways instead of wrapping.
- **`hasClear` and `clearButtonLabel` props** (default `false` and `'Clear'`). A clear button at the trailing edge, rendered only when the field has a value. Clicking it empties the field through the normal value path — the suggestion panel closes and diagnostics drop exactly as on a manual delete — and returns focus to the input.
- **New theme variables** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight` and `--flyql-border-hover`, covering corner radius, vertical padding, label weight and the hover border. All default to today's values, so nothing changes until a host sets them. See [Theming](/editor/theming/).

Bug fixes:

- **The leading gap no longer scrolls away.** It lived on the input's `padding-inline-start`, and padding on a horizontally scrollable box only exists at scroll offset 0, so a scrolled query ran underneath the label. Both horizontal gaps now sit on `.flyql-<root>__container`, which does not scroll.
- **The highlight overlay no longer trails the caret at full scroll.** A `width: 100%` on the overlay overrode its `right` offset — width wins over `right` on an absolutely positioned box — leaving the two text layers with different scroll extents.
- **`Home` and `End` move the view, not just the caret.** Both set the selection after `preventDefault()`, which suppresses the browser's own scroll-into-view, so on a scrolling query the caret went off screen and the keypress read as a no-op.

Documentation:

- The `submit` event and the keyboard table said Shift+Enter; the components have always emitted it on Ctrl/Cmd+Enter. Corrected in all 11 locales, with the actual Shift+Enter behaviour documented alongside it.

Hosts that override the padding of `.flyql-<root>__input` directly should re-check it: the rendered result is unchanged, but horizontal padding now lives on the container.

## 2026.08.23
Version: **1.2.0**

The editor components gained a text label next to the existing icon, in the slot on the left of the field. See [Editor Component](/editor/#label-and-icon).

New features:

- **`label` prop on `FlyqlEditor` and `FlyqlColumns`**, in both the Vue and React packages. The label renders inside the field, ahead of the query text; an overlong one truncates with an ellipsis at half the field width instead of squeezing the input. Clicking it focuses the input, and a text label becomes the input's accessible name. Vue also exposes a `label` slot for richer content.
- **`icon` is now a prop in Vue**, where it was slot-only. It accepts a string (rendered as text), a component, or `false` to drop the built-in glyph; the `icon` slot still takes precedence over the prop. In React the existing `icon` render prop now also accepts `false`.

Behavioral changes:

- **The icon and label share a new flex prefix element.** `.flyql-<root>__icon` is no longer absolutely positioned — it lives inside `.flyql-<root>__prefix`, and the input's left padding no longer reserves room for it. Stylesheets that positioned the icon themselves need updating; overrides that only remap `--flyql-*` variables are unaffected.
- **`--flyql-code-font-family` now defaults to a real stack** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — instead of bare `monospace`, which resolved to a different face in every browser (Menlo in Chrome on macOS, Courier in Safari) and changed the metrics the icon and label align against. Set the variable explicitly to keep the old behaviour.
- **The built-in magnifier glyph shifted down one viewBox unit** so its ring, rather than the ring plus handle, is centred on the text.

New theme variables — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset` and `--flyql-label-offset` — expose the label colour, the input line box, the gap between icon, label and text, and the two optical alignment nudges. See [Theming](/editor/theming/).

## 2026.08.14
Version: **1.1.1**

Bug fixes:

- **Boolean comparisons on JSON paths in the PostgreSQL generator.** A bare boolean literal on a JSON path (`jsonb_column.enabled = true`) fell through to the default text comparison, generating invalid SQL (`text = boolean`), while a quoted boolean (`= 'true'`) was guarded by `jsonb_typeof = 'string'` and silently matched nothing against JSON booleans. Bare booleans now generate a `jsonb_typeof(...) = 'boolean'` guard with a `::boolean` cast, mirroring the number handling, in Go, Python, and JavaScript.

## 2026.08.12
Version: **1.1.0**

The `values` allowlist on columns is now enforced consistently — and only where it makes sense — across the SQL generators, the in-memory matcher, and the validator. See [Values Allowlist](https://docs.flyql.dev/syntax/values/#values-allowlist) for the full semantics.

Behavioral changes:

- **`in` / `not in` lists are validated against the allowlist.** Each list element on an allowlisted column is checked during SQL generation; an out-of-allowlist element now fails with `unknown value` instead of silently matching zero rows. Null elements and column references are exempt. Queries that previously generated SQL with typo'd list elements will now be rejected.
- **The in-memory matcher enforces the allowlist.** When evaluating with a schema whose columns declare `values`, an out-of-allowlist `=` / `!=` value or `in`-list element raises `unknown value` (previously it evaluated silently, in parity-breaking contrast to the generators). Schema-free evaluation is unchanged.
- **New validator diagnostic `value_not_allowed`.** `diagnose()` now emits a positioned error when an equality value or in-list element falls outside the column's allowlist. The dialect-to-core schema bridges (`ToFlyQLSchema` / `toFlyQLSchema`) now carry `values`, so bridged schemas participate in the diagnostic.

To opt out of enforcement for a column, remove its `values` list from the schema.

Bug fixes:

- **`= null` works on allowlisted columns.** Null is a presence predicate, not a domain value: `col = null` / `col != null` on a column with a `values` allowlist now generate `IS NULL` / `IS NOT NULL` instead of failing with `unknown value`.
- **Patterns are no longer checked against the allowlist.** `like` / `ilike` / `~` / `!~` patterns on allowlisted columns generate normally; previously any pattern not literally present in the allowlist was rejected, making pattern matching on such columns impossible.
- **Go PostgreSQL generator resolves RHS column references before the allowlist check.** `col = other_column` on an allowlisted column now generates a column-to-column comparison on all generators; previously the Go PostgreSQL generator rejected it with `unknown value` while ClickHouse and StarRocks accepted it.

Documentation:

- New [Values Allowlist](https://docs.flyql.dev/syntax/values/#values-allowlist) section and a [NOT IN and SQL NULL](https://docs.flyql.dev/syntax/lists/#not-in-and-sql-null) note on three-valued logic, in all 11 locales.

## 2026.07.21
Version: **1.0.2**

Bug fixes:

- **Consistent character offsets for non-ASCII input.** The parser now scans input by Unicode code point in all three languages (Go scans as `[]rune`, JavaScript as `Array.from(text)`), so `Range` offsets advance one step per character regardless of byte or UTF-16 width. Previously Cyrillic and other multi-byte/astral characters desynced offsets across the Go, JavaScript, and Python ports.
- **Code-point token offsets in `tokenize()`.** `tokenize()` now reports `start`/`end` as Unicode code-point offsets in every language, identical across Python, Go, and JavaScript for all input. Previously Go emitted byte-width token spans and JavaScript emitted UTF-16-code-unit spans for non-ASCII (and astral) characters, breaking the gap-free offset invariant.
- **Valid PostgreSQL string escaping.** The PostgreSQL generator now emits escape-string literals (`E'...'`) for values that contain backslash escapes such as quotes or newlines. A plain `'...'` literal treats backslashes literally under `standard_conforming_strings` (the default), which could produce invalid SQL; values that need no escaping still render as plain `'...'`.

## 2026.05.08
Version: **1.0.0**

Initial public release.
