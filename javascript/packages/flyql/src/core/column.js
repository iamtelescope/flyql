import { FlyqlError } from './exceptions.js'
import { Type, parseFlyQLType } from '../flyql_type.js'

/**
 * The canonical, schema-aware Column used by the validator. Dialect
 * generators have their own opaque Column classes; bridge with the
 * dialect's `toFlyQLSchema` helper to feed the validator.
 */
export class Column {
    constructor(
        name,
        type,
        {
            values = [],
            displayName = '',
            rawIdentifier = '',
            matchName = null,
            suggest = true,
            children = null,
            autocomplete,
            tz = '',
            unit = '',
            valueType = '',
        } = {},
    ) {
        if (typeof type !== 'string') {
            throw new FlyqlError(
                `Column: second argument must be a Type token string (e.g. 'string', 'jsonstring'); ` +
                    `got ${typeof type}. If you are upgrading from the pre-spec API that accepted a ` +
                    `boolean here, the 'jsonString' positional parameter has been removed; ` +
                    `see migration guide at docs.flyql.dev/advanced/column-types`,
            )
        }
        this.name = name
        this.type = type
        this.values = values
        this.displayName = displayName
        this.rawIdentifier = rawIdentifier
        this.matchName = matchName !== null ? matchName : name
        this.suggest = suggest
        this.children = children
        this.tz = tz
        this.unit = unit
        // The type of the values of a Map column, set by the host
        // (Map(String, String) gives 'string'). Empty: not known, no check.
        this.valueType = valueType
        if (autocomplete !== undefined) this.autocomplete = autocomplete
    }

    get isNested() {
        return this.children != null
    }

    withRawIdentifier(identifier) {
        this.rawIdentifier = identifier
        return this
    }

    /**
     * Serialize this Column to a plain object that round-trips through
     * {@link ColumnSchema.fromPlainObject}. Empty-valued optional fields
     * (tz, unit, empty values array, null children) are omitted so the
     * output stays minimal.
     */
    asPlainObject() {
        const result = { type: this.type }
        if (this.values && this.values.length > 0) result.values = [...this.values]
        if (this.displayName) result.display_name = this.displayName
        if (this.rawIdentifier) result.raw_identifier = this.rawIdentifier
        if (this.matchName && this.matchName !== this.name) result.match_name = this.matchName
        if (this.suggest === false) result.suggest = this.suggest
        if (this.children != null) {
            // No prototype: a child with the name `__proto__` must be an
            // entry of the map, or JSON.stringify drops it.
            const childDict = Object.create(null)
            for (const [k, child] of Object.entries(this.children)) {
                if (child != null) childDict[k] = child.asPlainObject()
            }
            result.children = childDict
        }
        if (this.tz) result.tz = this.tz
        if (this.unit) result.unit = this.unit
        if (this.valueType) result.value_type = this.valueType
        return result
    }
}

// A lookup by a name from the query must see only the entries of the map.
// A plain object also answers for `constructor`, `toString` and the other
// names of Object.prototype.
export function ownValue(map, key) {
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined
}

export class ColumnSchema {
    constructor(columns) {
        this._columns = columns
        this._byLowerName = Object.create(null)
        for (const [k, v] of Object.entries(columns)) {
            this._byLowerName[k.toLowerCase()] = v
            if (v != null && v.children != null) {
                _lowercaseChildren(v)
            }
        }
    }

    get columns() {
        return this._columns
    }

    get(name) {
        return ownValue(this._byLowerName, name.toLowerCase()) || null
    }

    resolve(segments) {
        if (!segments || segments.length === 0) return null
        let col = ownValue(this._byLowerName, segments[0].toLowerCase())
        if (col == null) return null
        for (let i = 1; i < segments.length; i++) {
            if (col.children == null) return null
            col = ownValue(col.children, segments[i].toLowerCase())
            if (col == null) return null
        }
        return col
    }

    resolveWithPath(segments) {
        if (!segments || segments.length === 0) return null
        const rootKey = _findOriginalKey(this._columns, segments[0])
        if (!rootKey) return null
        let col = this._columns[rootKey]
        if (col == null) return null
        let parentPath = rootKey
        const pathSegments = [rootKey]

        for (let i = 1; i < segments.length; i++) {
            if (col.children == null) return null
            const childCol = ownValue(col.children, segments[i].toLowerCase())
            if (childCol == null) return null
            parentPath += '.' + (childCol.name || segments[i])
            pathSegments.push(childCol.name || segments[i])
            col = childCol
        }
        return { column: col, parentPath, pathSegments }
    }

    /**
     * Build a ColumnSchema from a `{name: {type, children, suggest, values, jsonstring}}`
     * dict. Strict mode: an unknown `type` value throws FlyqlError. The
     * legacy key `normalized_type` is detected and throws a targeted
     * migration error.
     */
    static fromPlainObject(obj) {
        const columns = Object.create(null)
        for (const [name, raw] of Object.entries(obj)) {
            const col = _columnFromPlainObject(name, raw)
            if (col != null) columns[name] = col
        }
        return new ColumnSchema(columns)
    }

    static fromColumns(columns) {
        const m = Object.create(null)
        for (const col of columns) {
            if (!(col.matchName in m)) {
                m[col.matchName] = col
            }
        }
        return new ColumnSchema(m)
    }
}

function _findOriginalKey(obj, target) {
    const lower = target.toLowerCase()
    for (const key of Object.keys(obj)) {
        if (key.toLowerCase() === lower) return key
    }
    return null
}

function _lowercaseChildren(col) {
    if (col.children == null) return
    // No prototype: a child with the name `__proto__` must be an entry of
    // the map, not the prototype of the map.
    const lowered = Object.create(null)
    for (const [k, child] of Object.entries(col.children)) {
        lowered[k.toLowerCase()] = child
        if (child != null && child.children != null) {
            _lowercaseChildren(child)
        }
    }
    col.children = lowered
}

function _columnFromPlainObject(name, raw) {
    if (raw == null || typeof raw !== 'object') return null
    if ('normalized_type' in raw || 'normalizedType' in raw) {
        throw new FlyqlError(
            `column "${name}": "normalized_type"/"normalizedType" field has been ` +
                `renamed to "type" in canonical column JSON; see migration guide at ` +
                `docs.flyql.dev/advanced/column-types`,
        )
    }
    if ('jsonstring' in raw) {
        throw new FlyqlError(
            `column "${name}": the 'jsonstring' boolean field has been removed; ` +
                `declare the column with 'type': 'jsonstring' instead; ` +
                `see migration guide at docs.flyql.dev/advanced/column-types`,
        )
    }
    let children = null
    if (raw.children != null && typeof raw.children === 'object') {
        children = Object.create(null)
        for (const [childName, childRaw] of Object.entries(raw.children)) {
            const child = _columnFromPlainObject(childName, childRaw)
            if (child != null) children[childName] = child
        }
    }
    // Lenient: unknown type strings are coerced to Type.Unknown so
    // editor-style raw strings (e.g. 'enum') flow through without
    // throwing; the editor normalizer remaps them at a later stage.
    // The legacy `normalized_type` key is still a hard error (above).
    const typeStr = raw.type || ''
    let flyqlType = Type.Unknown
    if (typeStr) {
        try {
            flyqlType = parseFlyQLType(typeStr)
        } catch {
            flyqlType = typeStr // preserve raw string for the editor normalizer
        }
    }
    let valueType = ''
    if (typeof raw.value_type === 'string' && raw.value_type !== '') {
        try {
            valueType = parseFlyQLType(raw.value_type)
        } catch (err) {
            throw new FlyqlError(`column "${name}": value_type: ${err.message}`)
        }
    }
    const col = new Column(name, flyqlType, {
        values: raw.values || [],
        suggest: raw.suggest !== undefined ? raw.suggest : true,
        matchName: name,
        children,
        autocomplete: raw.autocomplete,
        displayName: raw.display_name || raw.displayName || '',
        tz: raw.tz || '',
        unit: raw.unit || '',
        valueType,
    })
    if (raw.description) col.description = raw.description
    return col
}
