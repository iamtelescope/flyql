# flyql

A lightweight, injection-proof query language that parses human-readable filter expressions into a portable AST, transpiles to SQL across ClickHouse, PostgreSQL, and StarRocks, and evaluates in-memory.

## Installation

```bash
npm install flyql
# or
pnpm add flyql
```

Requires Node.js 16+.

## Quick Start

### Parse a query

```javascript
import { parse } from 'flyql'

const result = parse("status = 200 and active")
console.log(result.root)
```

### Generate SQL

```javascript
import { parse } from 'flyql'
import { generateWhere, newColumn } from 'flyql/generators/clickhouse'

const result = parse("status >= 400 and host like 'prod%'")

const columns = {
    status: newColumn({ name: 'status', type: 'UInt32' }),
    host: newColumn({ name: 'host', type: 'String' }),
}

const sql = generateWhere(result.root, columns)
console.log(sql)
```

Generators are available for ClickHouse, PostgreSQL, and StarRocks:

```javascript
import { generateWhere, newColumn } from 'flyql/generators/clickhouse'
import { generateWhere, newColumn } from 'flyql/generators/postgresql'
import { generateWhere, newColumn } from 'flyql/generators/starrocks'
```

### Match in-memory data

```javascript
import { match } from 'flyql/matcher'

const data = {
    status: 200,
    active: true,
    host: "prod-api-01",
}

const matches = match("status = 200 and active", data)
console.log(`Matches: ${matches}`) // true
```

The regex operators (`~` and `!~`) need a regex engine. There is no default, because the built-in `RegExp` is not safe for patterns from users. Install an RE2 package and pass it in:

```javascript
import { RE2JS } from 're2js'
import { match } from 'flyql/matcher'

match('host ~ "^prod-"', data, null, { regexEngine: RE2JS }) // true
```

Use `{ regexEngine: 'native' }` to select `RegExp` if you trust the source of the patterns. All other operators, `like` included, work without an engine. See [Pattern Matching](https://docs.flyql.dev/syntax/pattern-matching/#javascript-regex-engine).

`like` and `ilike` have a work limit, so a pattern from a user cannot block the event loop: the `maxLikeSteps` option (default 10,000,000 steps, `0` removes the limit). Usual patterns do not come near it. See [JavaScript LIKE Work Limit](https://docs.flyql.dev/syntax/pattern-matching/#javascript-like-work-limit).

### Transformers

```javascript
import { parse } from 'flyql'
import { generateWhere, newColumn } from 'flyql/generators/clickhouse'

const result = parse("message|upper = 'ERROR'")

const columns = { message: newColumn({ name: 'message', type: 'String' }) }
const sql = generateWhere(result.root, columns)
console.log(sql) // equals(upper(message), 'ERROR')
```

### Column parsing

```javascript
import { parse, parseToJson } from 'flyql/columns'

const parsed = parse("message, status")
for (const col of parsed) {
    console.log(`${col.name} (display: ${JSON.stringify(col.displayName)}, segments: ${col.segments})`)
}

// Enable transformers
const withTransforms = parse("message|chars(25) as msg, status", { transformers: true })

// Serialize to JSON
const json = parseToJson("message, status|upper", { transformers: true })
console.log(json)
```

> Framework components ship as separate packages: [`flyql-vue`](https://www.npmjs.com/package/flyql-vue) (Vue 3) and [`flyql-react`](https://www.npmjs.com/package/flyql-react) (React). See docs.flyql.dev for details.

### Editor engines

`flyql/editor` exposes the framework-agnostic editor engines that power the
`flyql-vue` and `flyql-react` components — tokenization-driven highlighting,
autocomplete suggestions, diagnostics, and caret helpers:

```js
import { EditorEngine, ColumnsEngine } from 'flyql/editor'

const engine = new EditorEngine(schemaColumns)
const html = engine.getHighlightTokens("level=error and service=api")
```

## Package Exports

| Import path | Description |
|---|---|
| `flyql` | Core parser, AST types, transformers |
| `flyql/core` | Parser and AST types only |
| `flyql/matcher` | In-memory query evaluation |
| `flyql/columns` | Column expression parsing |
| `flyql/transformers` | Transformer registry |
| `flyql/generators/clickhouse` | ClickHouse SQL generation |
| `flyql/generators/postgresql` | PostgreSQL SQL generation |
| `flyql/generators/starrocks` | StarRocks SQL generation |
| `flyql/highlight` | Syntax highlighting |
| `flyql/editor` | Framework-agnostic editor engines |

## Links

- Documentation: [docs.flyql.dev](https://docs.flyql.dev)
- Source: [github.com/iamtelescope/flyql](https://github.com/iamtelescope/flyql)
- Issues: [github.com/iamtelescope/flyql/issues](https://github.com/iamtelescope/flyql/issues)

## License

MIT
