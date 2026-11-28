# Changelog

All notable changes to FlyQL are documented here. The format mirrors the changelog on [docs.flyql.dev/changelog](https://docs.flyql.dev/changelog/).

FlyQL follows [Semantic Versioning](VERSIONING.md) starting with `1.0.0`. Versions `0.0.x` were pre-release development iterations and are not individually documented.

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
