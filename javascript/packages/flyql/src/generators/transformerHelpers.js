import { Type } from '../flyql_type.js'
import { defaultRegistry } from '../transformers/index.js'
import { Operator } from '../core/constants.js'
import { FlyqlError } from '../core/exceptions.js'
import { codePointLength } from '../core/key.js'
import { Parameter } from '../core/parameter.js'
import { getColumn, longestPrefix } from './nested.js'

// A cast writes its input more than one time, so a chain of casts multiplies
// the SQL. The first limit is for one chain, the second one for the full
// statement.
const MAX_COLUMN_COPIES = 100
const MAX_TRANSFORMER_SQL = 1_000_000
// The SQL of these conditions has the chain two times: a null test and a
// comparison.
const DOUBLE_OPERATORS = [Operator.TRUTHY, Operator.NOT_HAS]
// eslint-disable-next-line no-control-regex
const ESCAPED = /['"`\\\x00-\x1f]/g

// Throws if an argument of a transformer is a parameter without a value.
export function refuseUnboundArguments(transformers) {
    for (const t of transformers || []) {
        for (const arg of t.arguments || []) {
            if (arg instanceof Parameter) {
                throw new FlyqlError(
                    `unbound parameter '$${arg.name}' in transformer argument — call bindParams() before generating SQL`,
                )
            }
        }
    }
}

function argumentCountError(tDict, transformer) {
    const got = (tDict.arguments || []).length
    const requiredCount = transformer.argSchema.filter((s) => s.required).length
    const maxCount = transformer.argSchema.length
    if (got >= requiredCount && got <= maxCount) return null
    const expected = requiredCount === maxCount ? requiredCount : `${requiredCount}..${maxCount}`
    return `${tDict.name} expects ${expected} arguments, got ${got}`
}

// Returns how many times the SQL has the column, and the length of the other
// text. `uses` is how many times the SQL has the chain. The function does not
// build the SQL: it measures each transformer with two short names. A chain
// that is not correct is measured up to its error, which applyTransformerSQL
// gives.
function chainSize(transformers, dialect, registry, uses = 1) {
    let copies = 1
    let text = 0
    for (const tDict of transformers) {
        const transformer = registry.get(tDict.name)
        const args = tDict.arguments || []
        if (!transformer || argumentCountError(tDict, transformer) || args.some((arg) => arg instanceof Parameter)) {
            break
        }
        let size
        let growth
        try {
            size = codePointLength(transformer.sql(dialect, 'a', args))
            growth = Math.max(codePointLength(transformer.sql(dialect, 'aa', args)) - size, 0)
        } catch {
            // A wrong argument. The build of the SQL gives the same error.
            break
        }
        copies = Math.max(copies * growth, 1)
        text = text * growth + Math.max(size - growth, 0)
        if (copies * uses > MAX_COLUMN_COPIES) {
            throw new FlyqlError(`too many transformers: the SQL has the column more than ${MAX_COLUMN_COPIES} times`)
        }
    }
    return { copies: copies * uses, text: text * uses }
}

// Returns the approximate length of the SQL of a column, and the type of the
// column when the key has a path in it.
function measureColumn(segments, columns) {
    // Each segment has quotes and an operator. The SQL escapes some characters.
    let length = 0
    for (const segment of segments) {
        length += codePointLength(segment) + 8 + (segment.match(ESCAPED)?.length ?? 0)
    }
    for (let i = longestPrefix(segments, columns); i > 0; i--) {
        const column = getColumn(columns, segments.slice(0, i).join('.'))
        if (column) {
            length += codePointLength(column.rawIdentifier || '')
            return { length, pathType: i < segments.length ? column.flyqlType() : null }
        }
    }
    return { length, pathType: null }
}

// Counts the SQL of all transformers of one statement.
export class TransformerBudget {
    constructor(dialect, registry) {
        this._dialect = dialect
        this._registry = registry || defaultRegistry()
        this._total = 0
    }

    // Adds a chain before its SQL is built.
    add(length, transformers, uses = 1) {
        if (!transformers || transformers.length === 0) return
        const { copies, text } = chainSize(transformers, this._dialect, this._registry, uses)
        this._total += copies * length + text
        if (this._total > MAX_TRANSFORMER_SQL) {
            throw new FlyqlError(`transformers make too much SQL: the limit is ${MAX_TRANSFORMER_SQL} characters`)
        }
    }

    // Adds the chains of a query. `columns` must come from expandColumns.
    addTree(node, columns) {
        if (!node) return
        const key = node.expression?.key
        if (key?.transformers?.length) {
            const operator = node.expression.operator
            let uses = DOUBLE_OPERATORS.includes(operator) ? 2 : 1
            let { length, pathType } = measureColumn(key.segments, columns)
            if (this._dialect === 'clickhouse') {
                // A null test and a comparison.
                if (pathType === Type.JSON && operator === Operator.NOT_REGEX) uses = 2
                const first = getTransformerInputType(key.transformers, this._registry)
                // The leaf reads the type, the text and the raw value.
                if (pathType === Type.JSONString && first === Type.Any) length = length * 3 + 80
            }
            this.add(length, key.transformers, uses)
        }
        this.addTree(node.left, columns)
        this.addTree(node.right, columns)
    }
}

export function applyTransformerSQL(columnRef, transformers, dialect, registry = null) {
    if (!transformers || transformers.length === 0) return columnRef
    refuseUnboundArguments(transformers)
    if (!registry) registry = defaultRegistry()

    chainSize(transformers, dialect, registry)
    let result = columnRef
    for (const tDict of transformers) {
        const transformer = registry.get(tDict.name)
        if (!transformer) {
            throw new Error(`unknown transformer: ${tDict.name}`)
        }
        const error = argumentCountError(tDict, transformer)
        if (error) throw new Error(error)
        result = transformer.sql(dialect, result, tDict.arguments || [])
    }
    return result
}

export function getTransformerOutputType(transformers, registry = null) {
    if (!transformers || transformers.length === 0) return null
    if (!registry) registry = defaultRegistry()
    const last = registry.get(transformers[transformers.length - 1].name)
    return last ? last.outputType : null
}

export function getTransformerInputType(transformers, registry = null) {
    if (!transformers || transformers.length === 0) return null
    if (!registry) registry = defaultRegistry()
    const first = registry.get(transformers[0].name)
    return first ? first.inputType : null
}

const SCALAR_TRUTHY_TYPES = [Type.String, Type.Int, Type.Float, Type.Bool]

// Returns the value part of a truthy test for an expression of the given
// type. The caller tests the presence of the value. With no type, the
// expression is a string.
export function truthyValueSQL(expr, valueType) {
    if (valueType === Type.Int || valueType === Type.Float) return `${expr} != 0`
    if (valueType === Type.Bool) return expr
    if (!valueType || valueType === Type.String) return `${expr} != ''`
    return `${expr} IS NOT NULL`
}

// Returns the negation of truthyValueSQL.
export function falsyValueSQL(expr, valueType) {
    if (valueType === Type.Int || valueType === Type.Float) return `${expr} = 0`
    if (valueType === Type.Bool) return `NOT ${expr}`
    if (!valueType || valueType === Type.String) return `${expr} = ''`
    return `${expr} IS NULL`
}

// Returns the value part of a falsy test for the result of a transformer
// chain. A chain that starts with a transformer that accepts any input (a
// cast) can give null for a value that is present, and null is falsy, so the
// test also accepts null.
export function falsyChainValueSQL(expr, transformers, registry = null) {
    const outputType = getTransformerOutputType(transformers, registry)
    if (getTransformerInputType(transformers, registry) === Type.Any) {
        return falsySQL(expr, outputType)
    }
    return falsyValueSQL(expr, outputType)
}

// Returns the full truthy test for an expression of the given type. It is
// the same test as the test for a column of that type.
export function truthySQL(expr, valueType) {
    if (valueType === Type.Bool) return expr
    if (valueType && !SCALAR_TRUTHY_TYPES.includes(valueType)) return `(${expr} IS NOT NULL)`
    return `(${expr} IS NOT NULL AND ${truthyValueSQL(expr, valueType)})`
}

// Returns the negation of truthySQL.
export function falsySQL(expr, valueType) {
    if (valueType === Type.Bool) return `NOT ${expr}`
    if (valueType && !SCALAR_TRUTHY_TYPES.includes(valueType)) return `(${expr} IS NULL)`
    return `(${expr} IS NULL OR ${falsyValueSQL(expr, valueType)})`
}

export function validateTransformerChain(transformers, registry = null, baseType = 'string') {
    if (!transformers || transformers.length === 0) return
    if (!registry) registry = defaultRegistry()

    let currentType = baseType
    for (let i = 0; i < transformers.length; i++) {
        const tDict = transformers[i]
        const transformer = registry.get(tDict.name)
        if (!transformer) {
            throw new Error(`unknown transformer: ${tDict.name}`)
        }
        if (transformer.inputType !== Type.Any && transformer.inputType !== currentType) {
            throw new Error(
                `transformer chain type error: '${tDict.name}' at position ${i} ` +
                    `requires ${transformer.inputType} input, ` +
                    `but received ${currentType}`,
            )
        }
        currentType = transformer.outputType
    }
}
