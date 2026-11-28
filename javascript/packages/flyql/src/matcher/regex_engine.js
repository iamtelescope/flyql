import { FlyqlError } from '../core/exceptions.js'
import { ERR_REGEX_ENGINE_MISSING, MATCHER_MESSAGES } from '../errors_generated.js'

/**
 * The regex engine for the `~` and `!~` operators.
 *
 * The built-in `RegExp` backtracks, so one short pattern such as `(a+)+$` can
 * block the event loop for a very long time. Thus the matcher has no default
 * engine: the host selects one with the `regexEngine` option.
 *
 * `regexEngine` can be:
 *
 * - An RE2 implementation with a `compile(pattern)` function, for example the
 *   `RE2JS` class of the `re2js` package. RE2 matches in linear time, and it
 *   is the same regex dialect that the Python and Go matchers use.
 * - A function `(pattern, flags) => compiled`, where `flags` has zero or more
 *   of the letters `i`, `m`, `s`, `u`, and `compiled` has a
 *   `test(text) => boolean` function that searches in all of `text`.
 * - The string `'native'`, to use `RegExp`. This is the opt-out: use it only
 *   if the patterns come from a trusted source.
 */
export const NATIVE_REGEX_ENGINE = 'native'

const MISSING_ENGINE_HELP =
    "pass { regexEngine: RE2JS } (the 're2js' package) for linear-time matching, " +
    "or { regexEngine: 'native' } to use RegExp, which is not safe for untrusted patterns"

function nativeFactory(pattern, flags) {
    return new RegExp(pattern, flags)
}

/**
 * Make a factory from an RE2 implementation that has `compile(pattern)`.
 * The flags go into the pattern as an inline group, which each RE2
 * implementation reads. RE2 is always in Unicode mode, so `u` is not needed.
 */
function re2Factory(engine) {
    return (pattern, flags) => {
        const inline = flags.replace(/u/g, '')
        return engine.compile(inline ? `(?${inline})${pattern}` : pattern)
    }
}

/**
 * Turn the `regexEngine` option into a factory `(pattern, flags) => compiled`.
 * Returns `null` if no engine is set.
 */
export function resolveRegexEngine(engine) {
    if (engine === null || engine === undefined) return null
    if (engine === NATIVE_REGEX_ENGINE) return nativeFactory
    if ((typeof engine === 'function' || typeof engine === 'object') && typeof engine.compile === 'function') {
        return re2Factory(engine)
    }
    if (typeof engine === 'function') return engine
    throw new FlyqlError(
        "invalid regexEngine option: expected an RE2 implementation with compile(), a function, or 'native'",
    )
}

/** The error for a regex operator when no engine is set. */
export function regexEngineMissingError() {
    return new FlyqlError(`${MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING]}: ${MISSING_ENGINE_HELP}`)
}
