/**
 * Completion of parameter names and template modifiers. The two editor engines
 * use it.
 */

// The first group keeps the time linear for a long run of `$`.
const REFERENCE_PREFIX_RE = /(?:^|[^$])(\$+)(\{?)([A-Za-z0-9_]*)(?::([A-Za-z0-9_]*))?$/

/**
 * Find the unfinished reference at the end of `text`: `$na`, `${na`, and in a
 * quoted string with `interpolate` `${na` and `${name:mo`.
 *
 * @param {string} text - the text before the cursor
 * @param {{ quoted: boolean, interpolate: boolean }} position
 * @returns {{ expecting: 'parameter'|'modifier', referencePrefix: string, referenceBraces: boolean } | null}
 */
export function findReferencePrefix(text, { quoted, interpolate }) {
    const match = REFERENCE_PREFIX_RE.exec(text)
    if (!match) return null
    const [, dollars, brace, name, modifier] = match
    if (quoted) {
        // `$$` is a dollar sign, so `$${` does not open a reference.
        if (!interpolate || !brace || dollars.length % 2 === 0) return null
    } else if (dollars.length > 1 || modifier !== undefined) {
        return null
    }
    if (modifier !== undefined) {
        if (!name) return null
        return { expecting: 'modifier', referencePrefix: modifier, referenceBraces: true }
    }
    return { expecting: 'parameter', referencePrefix: name, referenceBraces: brace !== '' }
}

/**
 * Set the options of an engine for parameters. Return true when the contents
 * of the options changed: a host can give a new array with the same names at
 * each render.
 */
export function applyReferenceOptions(engine, { parameters, interpolate, modifiers }) {
    engine.setParameters(parameters)
    engine.setInterpolate(interpolate)
    engine.setModifiers(modifiers)
    const key = JSON.stringify([parameters ?? null, interpolate === true, modifiers ?? null])
    const changed = key !== engine._referenceOptionsKey
    engine._referenceOptionsKey = key
    return changed
}

export function isReferenceContext(ctx) {
    return !!ctx && (ctx.expecting === 'parameter' || ctx.expecting === 'modifier')
}

/** Report if the cursor is between the `$` and the `{` of `${name}`. */
function isBeforeBrace(ctx, textAfterCursor) {
    return (
        ctx.expecting === 'parameter' &&
        !ctx.referenceBraces &&
        ctx.referencePrefix === '' &&
        textAfterCursor.startsWith('{')
    )
}

/** The text of the unfinished reference that a suggestion must match. */
export function referenceFilterPrefix(ctx) {
    return (ctx.expecting === 'parameter' ? '$' : '') + ctx.referencePrefix
}

/**
 * The suggestions for a context with `findReferencePrefix` fields.
 *
 * @param {object} ctx
 * @param {string} textAfterCursor
 * @param {{ parameters: string[]|null, modifiers: string[] }} names
 */
export function getReferenceSuggestions(ctx, textAfterCursor, { parameters, modifiers }) {
    const isParameter = ctx.expecting === 'parameter'
    const prefix = ctx.referencePrefix.toLowerCase()
    // The name of a reference with a modifier does not end the reference.
    const close = ctx.referenceBraces && !/^[A-Za-z0-9_]*:/.test(textAfterCursor) ? '}' : ''
    const insertName = (name) => {
        if (isBeforeBrace(ctx, textAfterCursor)) return '${' + name + '}'
        return (isParameter && !ctx.referenceBraces ? '$' : '') + name + close
    }
    return ((isParameter ? parameters : modifiers) || [])
        .filter((name) => name.toLowerCase().startsWith(prefix))
        .map((name) => ({
            label: isParameter ? '$' + name : name,
            insertText: insertName(name),
            type: 'value',
            detail: ctx.expecting,
            // Only a parameter that is the whole value gets a space after it.
            appendSpace: ctx.appendSpace === true,
        }))
}

/** The range that a suggestion of `getReferenceSuggestions` replaces. */
export function getReferenceInsertRange(ctx, fullText) {
    const cursor = ctx.textBeforeCursor.length
    const dollar = ctx.expecting === 'parameter' && !ctx.referenceBraces ? 1 : 0
    const after = (fullText || '').slice(cursor)
    let restRe = /^[A-Za-z0-9_]*/
    if (ctx.referenceBraces) restRe = /^[A-Za-z0-9_]*\}?/
    else if (isBeforeBrace(ctx, after)) restRe = /^\{[A-Za-z0-9_]*\}?/
    const rest = restRe.exec(after)[0]
    return { start: cursor - ctx.referencePrefix.length - dollar, end: cursor + rest.length }
}

/**
 * Report if the diagnostic is about a name at the end of the text that is the
 * start of a known name: the user is still typing.
 */
export function isUnfinishedParameter(diagnostic, text, parameters) {
    const match = /^unknown parameter: \$(.+)$/.exec(diagnostic.message)
    if (!match || !text.endsWith('$' + match[1])) return false
    return (parameters || []).some((name) => name.startsWith(match[1]))
}
