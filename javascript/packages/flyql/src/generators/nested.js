// Nested columns.
//
// A column with children is a group: it has no SQL of its own, and each child
// is a full column (identifier, type, values, children of its own). A key is
// resolved against the tree segment by segment: `subject.kind` is the child
// `kind` of the column `subject`. The segments that remain after a leaf are a
// path inside that leaf, by the type of the leaf, as for a top-level column.
//
// The generator code works on a flat column map and reads the first key
// segment as the column name. Two functions adapt nested columns to it:
//
//   - expandColumns adds each nested column to the map under its dotted
//     path ("subject.kind").
//   - resolveNestedKey rewrites a key so that its first segment is the
//     dotted path of the leaf.
//
// A map with no nested column and a key on a flat column pass through
// unchanged.
//
// A child is found by `matchName`, which is the name of the definition in
// each dialect. `name` is not used: the ClickHouse column stores the escaped
// SQL identifier there.

import { Type } from '../flyql_type.js'
import { FlyqlError } from '../core/exceptions.js'
import { Column as FCol } from '../core/column.js'

const NESTED_PATH_SEPARATOR = '.'

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

// The keys that resolveNestedKey made. The raw text and the source ranges of
// such a key still describe the key of the caller, not the new segments, so
// code that reads the raw text must know.
const resolvedNestedKeys = new WeakSet()

/** True if the column is a group: it has one child or more. */
export function hasChildren(column) {
    return column != null && Array.isArray(column.children) && column.children.length > 0
}

/**
 * Builds the children of a dialect column from the `children` option. An item
 * is a column of the dialect or a definition (an options object).
 * The result is null if there is no child, so that a group is easy to find.
 */
export function buildChildren(children, ColumnClass) {
    if (children == null) {
        return null
    }
    if (!Array.isArray(children)) {
        throw new FlyqlError(`Column: 'children' must be an array of columns or column definitions`)
    }
    if (children.length === 0) {
        return null
    }
    return children.map((child) => (child instanceof ColumnClass ? child : new ColumnClass(child)))
}

/**
 * The largest number of segments that the name of a column can have. A long
 * path does not need a check of each of its prefixes.
 */
export function longestPrefix(segments, columns) {
    if (segments.length <= 8) return segments.length
    // A segment can have a dot in it, so a name can have less segments.
    let dots = 0
    for (const name in columns) dots = Math.max(dots, name.split(NESTED_PATH_SEPARATOR).length - 1)
    return Math.min(segments.length, dots + 1)
}

/**
 * Returns a column map that also has each nested column under its dotted
 * path. It returns the input map if no column has children. A key that is
 * already in the map is kept: an explicit entry wins.
 */
/**
 * Finds a column in the column map of a generator. A name such as
 * `constructor` or `toString` must not find a property of Object.prototype:
 * the generator would read that function as a column. A map with its own
 * prototype keeps its usual lookup.
 */
export function getColumn(columns, name) {
    if (columns == null) {
        return undefined
    }
    if (hasOwn(columns, name)) {
        return columns[name]
    }
    const proto = Object.getPrototypeOf(columns)
    if (proto === null || proto === Object.prototype) {
        return undefined
    }
    return columns[name]
}

export function expandColumns(columns) {
    if (columns == null) {
        return columns
    }
    let nested = false
    for (const name of Object.keys(columns)) {
        if (hasChildren(columns[name])) {
            nested = true
            break
        }
    }
    if (!nested) {
        return columns
    }
    // A copy, because the map of the caller must not change. The prototype
    // is kept so that a lookup gives the same result as in the input map.
    const expanded = Object.assign(Object.create(Object.getPrototypeOf(columns)), columns)
    for (const name of Object.keys(columns)) {
        addNestedColumns(expanded, columns, name, columns[name])
    }
    return expanded
}

function addNestedColumns(expanded, explicit, path, column) {
    if (!hasChildren(column)) {
        return
    }
    for (const child of column.children) {
        if (child == null) {
            continue
        }
        const childPath = path + NESTED_PATH_SEPARATOR + child.matchName
        if (!hasOwn(explicit, childPath)) {
            expanded[childPath] = child
        }
        addNestedColumns(expanded, explicit, childPath, child)
    }
}

function findChild(column, name) {
    for (const child of column.children) {
        if (child != null && child.matchName === name) {
            return child
        }
    }
    return null
}

/** The error for a key that stops at a column that has children. */
export function columnHasChildrenError(path, column) {
    const names = column.children.filter((child) => child != null).map((child) => child.matchName)
    return new Error(`${path} has columns of its own: ${names.join(', ')}`)
}

/**
 * The check for the longest-match column lookup of SELECT and of right-hand
 * column references. A column with children has no SQL of its own. The
 * segments after it must name a child, and the longest match found none.
 * `matched` is the number of key segments that the lookup used.
 */
export function assertNotGroup(column, segments, matched) {
    if (!hasChildren(column)) {
        return
    }
    if (matched === segments.length) {
        throw columnHasChildrenError(segments.slice(0, matched).join(NESTED_PATH_SEPARATOR), column)
    }
    throw new Error(`unknown column: ${segments.slice(0, matched + 1).join(NESTED_PATH_SEPARATOR)}`)
}

/**
 * Resolves a key against the column tree.
 *
 * If the first segment names a column with children, the function walks the
 * children while the next segment names a child, and returns a copy of the
 * expression whose key starts with the dotted path of the column that it
 * reached. `columns` must come from expandColumns, so that the dotted path
 * is in the map.
 *
 * It returns the expression unchanged if the first segment names a flat
 * column or no column (the caller reports an unknown column).
 */
export function resolveNestedKey(expr, columns) {
    const key = expr.key
    const segments = key.segments
    if (!segments || segments.length === 0) {
        return expr
    }
    let column = hasOwn(columns, segments[0]) ? columns[segments[0]] : null
    if (!hasChildren(column)) {
        return expr
    }
    let path = segments[0]
    let consumed = 1
    while (hasChildren(column)) {
        if (consumed === segments.length) {
            throw columnHasChildrenError(path, column)
        }
        const child = findChild(column, segments[consumed])
        if (child === null) {
            throw new Error(`unknown column: ${path}${NESTED_PATH_SEPARATOR}${segments[consumed]}`)
        }
        path += NESTED_PATH_SEPARATOR + child.matchName
        column = child
        consumed++
    }

    // Copies, because the expression of the caller must not change.
    const resolvedKey = Object.assign(Object.create(Object.getPrototypeOf(key)), key)
    resolvedKey.segments = [path, ...segments.slice(consumed)]
    resolvedKey.isSegmented = resolvedKey.segments.length > 1
    if (Array.isArray(key.quotedSegments) && key.quotedSegments.length >= consumed) {
        resolvedKey.quotedSegments = [false, ...key.quotedSegments.slice(consumed)]
    }
    resolvedNestedKeys.add(resolvedKey)

    const resolved = Object.assign(Object.create(Object.getPrototypeOf(expr)), expr)
    resolved.key = resolvedKey
    return resolved
}

/** True if resolveNestedKey made this key. */
export function isResolvedNestedKey(key) {
    return resolvedNestedKeys.has(key)
}

/**
 * Converts a nested dialect column to a canonical column. A column with
 * children becomes a nested column of type Struct, so that the validator
 * reports a segment that names no child.
 * A nested column has the name of its definition: its raw identifier can be
 * an SQL expression, which is not a name.
 */
export function toFlyQLColumn(column) {
    const name = column.matchName
    if (!hasChildren(column)) {
        return new FCol(name, column.flyqlType(), {
            matchName: name,
            values: column.values,
            displayName: column.displayName,
        })
    }
    // No prototype: a child can have the name `__proto__`.
    const children = Object.create(null)
    for (const child of column.children) {
        if (child != null) {
            children[child.matchName] = toFlyQLColumn(child)
        }
    }
    return new FCol(name, Type.Struct, { matchName: name, displayName: column.displayName, children })
}
