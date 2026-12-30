import { ColumnRef, Unset, bindParams } from 'flyql'

/** Change the marker texts of the cases to Unset and ColumnRef. */
function withMarkers(value) {
    if (value === '__flyql_unset__') return Unset
    return value?.$columnref ? new ColumnRef(value.$columnref) : value
}

/** Bind the `params` of a case in tests-data/e2e/test_cases.json. */
export function bindCase(root, params) {
    if (!params) return
    const values = Object.fromEntries(Object.entries(params).map(([name, value]) => [name, withMarkers(value)]))
    bindParams(root, values, { interpolate: true })
}
