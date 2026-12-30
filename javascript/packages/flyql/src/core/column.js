import { FlyqlError } from './exceptions.js'
import { Type, parseFlyQLType, typePermitsUnknownChildren } from '../flyql_type.js'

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

/**
 * A set of columns with lookup by name and by nested path. The names are
 * case-sensitive, as in the SQL generators: `Name` and `name` are different
 * columns.
 */
export class ColumnSchema {
    constructor(columns) {
        this._columns = columns
    }

    get columns() {
        return this._columns
    }

    get(name) {
        return ownValue(this._columns, name) || null
    }

    resolve(segments) {
        if (!segments || segments.length === 0) return null
        let col = this.get(segments[0])
        for (let i = 1; i < segments.length; i++) {
            if (col == null || col.children == null) return null
            col = ownValue(col.children, segments[i]) || null
        }
        return col
    }

    /**
     * Report if a record of this schema can have the path. A column that has
     * no list of its children accepts any path below it.
     */
    hasPath(segments) {
        if (!segments || segments.length === 0) return false
        if (this.get(segments.join('.'))) return true
        let col = this.get(segments[0])
        for (let i = 1; i < segments.length; i++) {
            if (!col) return false
            const child = col.children ? ownValue(col.children, segments[i]) : null
            if (!child) {
                const hasChildren = col.children && Object.keys(col.children).length > 0
                const isOpen = (col.type === Type.Array || col.type === Type.Struct) && !hasChildren
                return isOpen || typePermitsUnknownChildren(col.type)
            }
            col = child
        }
        return Boolean(col)
    }

    resolveWithPath(segments) {
        const column = this.resolve(segments)
        if (!column) return null
        return { column, parentPath: segments.join('.'), pathSegments: [...segments] }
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
