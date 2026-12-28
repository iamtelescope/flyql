import { Type } from '../flyql_type.js'
import { defaultRegistry } from '../transformers/index.js'

export function applyTransformerSQL(columnRef, transformers, dialect, registry = null) {
    if (!transformers || transformers.length === 0) return columnRef
    if (!registry) registry = defaultRegistry()

    let result = columnRef
    for (const tDict of transformers) {
        const transformer = registry.get(tDict.name)
        if (!transformer) {
            throw new Error(`unknown transformer: ${tDict.name}`)
        }
        const args = tDict.arguments || []
        const requiredCount = transformer.argSchema.filter((s) => s.required).length
        const maxCount = transformer.argSchema.length
        if (args.length < requiredCount || args.length > maxCount) {
            let expectStr
            if (requiredCount === maxCount) {
                expectStr = `${requiredCount} arguments`
            } else {
                expectStr = `${requiredCount}..${maxCount} arguments`
            }
            throw new Error(`${tDict.name} expects ${expectStr}, got ${args.length}`)
        }
        result = transformer.sql(dialect, result, args)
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
