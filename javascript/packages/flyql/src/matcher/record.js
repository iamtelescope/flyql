import { parseKey } from '../core/key.js'
import { parseArrayIndex } from '../core/arrayIndex.js'

// A key from the query must find only the data of the record. A plain
// object also answers for `constructor`, `toString` and the other names of
// Object.prototype, and such a function is a truthy value.
function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key)
}

function isProbablyJSONString(value) {
    if (typeof value !== 'string') return false
    if (value.startsWith('{') && value.endsWith('}')) return true
    if (value.startsWith('[') && value.endsWith(']')) return true
    return false
}

function extractPath(value, path) {
    let current = value
    for (const key of path) {
        if (current === null || current === undefined || typeof current !== 'object') return null
        if (Array.isArray(current)) {
            // The same strict index rule as in the SQL generators: `1junk`
            // and `0x1` are not indexes.
            const idx = parseArrayIndex(key)
            if (isNaN(idx) || idx >= current.length) return null
            current = current[idx]
        } else {
            if (!hasOwn(current, key)) return null
            current = current[key]
        }
    }
    return current
}

export class Record {
    constructor(data) {
        this.data = data
    }

    getValue(rawKey) {
        return this.getPath(parseKey(rawKey).segments)
    }

    getPath(segments) {
        const rootKey = segments[0]
        const path = segments.slice(1)

        if (this.data == null || !hasOwn(this.data, rootKey)) return null
        const value = this.data[rootKey]
        if (value === undefined) return null

        if (path.length === 0) return value

        if (isProbablyJSONString(value)) {
            try {
                const parsed = JSON.parse(value)
                return extractPath(parsed, path)
            } catch {
                return null
            }
        }

        if (typeof value === 'object' && value !== null) {
            return extractPath(value, path)
        }

        return null
    }
}
