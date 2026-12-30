"""Code generated from reference/reference.md.tmpl — DO NOT EDIT.
Run `make generate-reference` at the repo root to regenerate."""

from __future__ import annotations

REFERENCE_VERSION = "3.0.0"

TRANSFORMERS_TOKEN = "@@TRANSFORMERS@@"

REFERENCE_HEADER = (
    "# FlyQL 3.0.0 reference\n"
    "\n"
    "FlyQL is a small query language. It is not SQL, LogQL or Lucene. A filter selects rows; a columns expression selects the columns to return. Write only what this reference shows."
)

REFERENCE_SECTIONS: dict[str, str] = {
    "filter": (
        "## filter\n"
        "\n"
        "A filter is one or more conditions joined with `and` / `or`, negated with `not`, grouped with `( )`. Precedence: `not`, then `and`, then `or`. Keywords are lowercase only. Spaces around operators are optional.\n"
        "\n"
        "A condition is `key operator value`, or a key alone: `active` is true when the value is not null, not empty, not 0 and not false; `not active` is the opposite.\n"
        "\n"
        "Operators:\n"
        '- `=` `!=`: equal, not equal. `= null` means "is null", `!= null` means "is not null".\n'
        "- `>` `>=` `<` `<=`: numbers, strings (alphabetical order) and dates.\n"
        "- `~` `!~`: regex match, no match. Quote the pattern. Inline flags: `(?i)`, `(?m)`, `(?s)`.\n"
        "- `like` `not like` `ilike` `not ilike`: wildcard match. `%` is any text, `_` is one character, `\\%` and `\\_` are literal. `ilike` ignores case.\n"
        "- `in` `not in`: the value is in a list, `[v1, v2]`. Square brackets, commas, mixed types permitted.\n"
        "- `has` `not has`: contains ONE value: a substring of a string, an item of an array, a key of a map or JSON.\n"
        "\n"
        "Values:\n"
        "- String: ALWAYS quoted, `'x'` or `\"x\"` (the same). Put `\\` before a quote of the same type inside it.\n"
        "- Number: `42`, `-1`, `3.14`.\n"
        "- `true`, `false`, `null`: lowercase only. `null` only with `=` and `!=`.\n"
        "- A word without quotes is a reference to another column: `updated_at > created_at`.\n"
        "- Date functions: see section `dates`.\n"
        "- Parameter `$name`, `${name}` or `$1`: only if the host supplies values for it. A name has ASCII letters, digits and `_`, and does not start with a digit. `in $name` with no brackets is a whole list.\n"
        "- Template `'text ${name}'` in a quoted string: only if the host supports it. If it does not, the string is text.\n"
        "\n"
        "Keys:\n"
        "- Letters, digits and `_` `-` `:` `/` `@` need no quotes.\n"
        "- A nested path uses `.`: `request.headers.host`. An array index starts at 0: `tags.0`.\n"
        '- Quote a segment that has a dot, a space or other characters: `"user.id".kind`, `"unit price"`.\n'
        '- Quote a key that is a keyword: `"not" = 1`.\n'
        "- A transformer follows the key after `|`. The list is in section `columns`.\n"
        "\n"
        "```flyql\n"
        "level = 'error' and status >= 500\n"
        "status = 200 and (env = 'prod' or env = 'staging') and not archived\n"
        'message ~ "(?i)timeout|refused"\n'
        "host like 'prod-%' and path not like '/health%'\n"
        "status in [500, 502, 503] and method not in ['GET', 'HEAD']\n"
        "env = $env and status in $codes and region in [${region}, 'eu']\n"
        "tags has 'urgent' and message not has 'test'\n"
        "user.email = null or not user.active\n"
        'request.headers."content.type" != "text/html"\n'
        "message|lower has 'error' and message|len > 100\n"
        "name = 'O\\'Brien' or name = \"O'Brien\"\n"
        "```\n"
        "\n"
        "Parse errors, with the correct form:\n"
        "\n"
        "```flyql-fix\n"
        "a = 1 AND b = 2      =>  a = 1 and b = 2\n"
        "a = 1 && b = 2       =>  a = 1 and b = 2\n"
        "a = 1, b = 2         =>  a = 1 and b = 2\n"
        "NOT a = 1            =>  not a = 1\n"
        "a == 1               =>  a = 1\n"
        "a <> 1               =>  a != 1\n"
        "a =~ 'x.*'           =>  a ~ 'x.*'\n"
        "a IS NULL            =>  a = null\n"
        "a is not null        =>  a != null\n"
        "a LIKE 'x%'          =>  a like 'x%'\n"
        "a contains 'x'       =>  a has 'x'\n"
        "a in (1, 2)          =>  a in [1, 2]\n"
        "a between 1 and 5    =>  a >= 1 and a <= 5\n"
        "a > null             =>  a != null\n"
        "```\n"
        "\n"
        "No parse error, but the meaning is wrong: the value without quotes is read as a column name.\n"
        "\n"
        "```flyql-trap\n"
        "level = error        =>  level = 'error'\n"
        "a = NULL             =>  a = null\n"
        "a = True             =>  a = true\n"
        "ts > now-15m         =>  ts > ago(15m)\n"
        "```"
    ),
    "columns": (
        "## columns\n"
        "\n"
        "A columns expression is a list of columns, separated with commas. It has no `select`, no `*`, no functions and no arithmetic.\n"
        "\n"
        "One column: `name`, then optional `|transformer` steps, then optional `as alias`, then optional `|renderer` steps.\n"
        "\n"
        '- Name: a column or a nested path, `request.headers.host`. Quote a segment as in a filter: `labels."my key"`.\n'
        "- Transformer: `|name` or `|name(arg, arg)`. It changes the value. Steps apply from left to right. Quote string arguments.\n"
        "- Alias: `as name`.\n"
        "- Renderer: `|name(args)` after the alias. It changes only the display, it needs an alias, and it exists only if the host defines it.\n"
        "\n"
        "```flyql-columns\n"
        "timestamp, level, message\n"
        "request.headers.host as host, status\n"
        "message|upper as msg\n"
        "message|lower|len as size\n"
        'tags|split(",") as tag_list\n'
        "```\n"
        "\n"
        "```flyql-columns-fix\n"
        "message msg          =>  message as msg\n"
        "count(*)             =>  message|len as size\n"
        "a; b                 =>  a, b\n"
        "```\n"
        "\n"
        "Transformers (`?` marks an optional argument; input type -> output type):\n"
        "@@TRANSFORMERS@@\n"
        "\n"
        "The output type of a step must be the input type of the next step. Transformers also work on a filter key.\n"
        "\n"
        "`message|len|upper` is an error, because `len` gives an int and `upper` needs a string."
    ),
    "dates": (
        "## dates\n"
        "\n"
        "A fixed date or time is ISO-8601, with or without quotes: `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS`, with optional `.fff` and optional `Z` or `+HH:MM`. A space in place of `T` needs quotes.\n"
        "\n"
        "```flyql\n"
        "created_at >= 2026-01-31\n"
        "created_at >= '2026-01-31T12:00:00Z' and created_at < '2026-02-01 00:00:00'\n"
        "```\n"
        "\n"
        "A relative time is a function. Function names are case-sensitive.\n"
        "- `ago(duration)`: the current time minus the duration. A duration has no quotes. It is one or more number+unit pairs with the units `w` `d` `h` `m` `s`: lowercase, largest unit first, each unit one time at most. Examples: `30s`, `1h30m`, `1w2d`. There is no month or year unit.\n"
        "- `now()`: the current time.\n"
        "- `today()` or `today('Europe/Berlin')`: the date of today, with an optional IANA timezone.\n"
        "- `startOf('day')`, `startOf('week')`, `startOf('month')`: the start of the current day, week (Monday) or month. An optional second argument is a timezone.\n"
        "\n"
        "```flyql\n"
        "ts > ago(15m)\n"
        "ts >= ago(1h30m) and ts < now()\n"
        "day = today('UTC')\n"
        "ts >= startOf('week', 'Asia/Tokyo')\n"
        "```\n"
        "\n"
        "A function is a value for `=` `!=` `>` `>=` `<` `<=` only. It cannot be in a list. Arithmetic does not exist.\n"
        "\n"
        "```flyql-fix\n"
        "ts > ago(30m1h)      =>  ts > ago(1h30m)\n"
        "ts > ago(1H)         =>  ts > ago(1h)\n"
        "ts > ago('1h')       =>  ts > ago(1h)\n"
        "ts > ago(1 hour)     =>  ts > ago(1h)\n"
        "ts > now() - 1h      =>  ts > ago(1h)\n"
        "ts > startOf(day)    =>  ts > startOf('day')\n"
        "```"
    ),
    "errors": (
        "## errors\n"
        "\n"
        "A parse error has an errno, a message and a range (character offsets, the end is not included). The parser stops at the first error: correct it, then check again. A validator diagnostic has a code, a message and a range; the validator needs the column schema and reports all problems together.\n"
        "\n"
        "Filter parse errors (errno, message):\n"
        '- 6 "unclosed string": Close the quote. Put `\\` before a quote of the same type inside the string.\n'
        '- 10 "unknown operator": Use `=` not `==`, `!=` not `<>`, `~` not `=~`, `= null` not `is null`.\n'
        '- 20 "invalid character": After a condition only lowercase `and`, `or` or `)` can follow. `AND`, `&&`, `||`, `,` and arithmetic are not valid.\n'
        '- 25 "unexpected EOF": Add the value after the operator, or the condition after `and` / `or` / `not`.\n'
        '- 32 "expected operator or boolean operator": The word after the key is not an operator. Operators are lowercase; `is`, `between` and `contains` do not exist.\n'
        "- 42 \"expected '['\": A list uses square brackets: `in [1, 2]`.\n"
        "- 46 \"expected ',' or ']'\": Separate list values with `,` and close the list with `]`.\n"
        '- 51 "null value cannot be used with operator": Use `null` only with `=` or `!=`.\n'
        '- 70 "unknown function": The functions are `ago`, `now`, `today` and `startOf` (case-sensitive).\n'
        "- 71 \"invalid function argument\": `startOf` takes a quoted unit: `'day'`, `'week'` or `'month'`. A timezone is a quoted string.\n"
        '- 72 "function not allowed with operator": Use a function only with `=` `!=` `>` `>=` `<` `<=`.\n'
        '- 73 "invalid duration": A duration has no quotes and no spaces. Units `w` `d` `h` `m` `s`: lowercase, largest first, for example `1h30m`.\n'
        "\n"
        "Columns parse errors (errno, message):\n"
        '- 2 "invalid character": A column name must be here. `*` does not exist: name each column.\n'
        '- 4 "invalid character, expected alias operator": Separate columns with `,`. Put `as` before an alias.\n'
        '- 6 "invalid character": Functions and arithmetic do not exist. Use a transformer after `|`. Separate columns with `,`.\n'
        '- 11 "renderers are not enabled": The host does not permit renderers. Remove the `|...` part after the alias.\n'
        '- 17 "transformers are not enabled": The host does not permit transformers. Remove the `|...` part.\n'
        '- 18 "renderers require an alias": Add `as alias` before the renderer.\n'
        '- 19 "invalid column name": Close the quote of the column name.\n'
        "\n"
        "Validator codes:\n"
        "- `unknown_column`: Use a column name from the schema. Check each segment of a nested path.\n"
        "- `unknown_transformer`: Use a transformer from the list in section `columns`.\n"
        "- `arg_type`: Give the argument in the type that the transformer accepts.\n"
        "- `chain_type`: The transformer cannot take the type that the column or the step before it gives. Change the order or remove the step.\n"
        "- `unknown_column_value`: A value without quotes is a column reference. Quote it if you want a string.\n"
        "- `invalid_datetime_literal`: Use an ISO-8601 date, for example `2026-01-31T12:00:00Z`.\n"
        "- `value_not_allowed`: The column accepts only a fixed set of values. Use one of them.\n"
        "- `invalid_number_literal`: The left side is a number. Give a number, for example `status = 500`.\n"
        "- `number_for_text_value`: The map values are text. Add a cast: `attrs.status|int >= 500`.\n"
        "- `invalid_regex`: The pattern of `~` or `!~` must be a valid RE2 regular expression. Close each `(` and `[`, or put `\\` before it to match it as text."
    ),
}

# The lines that need a transformer: section id -> line -> names.
REFERENCE_CONDITIONAL_LINES: dict[str, dict[str, tuple[str, ...]]] = {
    "filter": {
        "message|lower has 'error' and message|len > 100": (
            "len",
            "lower",
        ),
    },
    "columns": {
        "message|upper as msg": ("upper",),
        "message|lower|len as size": (
            "len",
            "lower",
        ),
        'tags|split(",") as tag_list': ("split",),
        "count(*)             =>  message|len as size": ("len",),
        "`message|len|upper` is an error, because `len` gives an int and `upper` needs a string.": (
            "len",
            "upper",
        ),
    },
    "dates": {},
    "errors": {},
}
