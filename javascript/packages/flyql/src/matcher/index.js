import { parse } from '../core/parser.js'
import { Evaluator } from './evaluator.js'
import { Record } from './record.js'
import { DEFAULT_MAX_LIKE_STEPS, compileLike, matchLike } from './like.js'

export { Evaluator, Record, DEFAULT_MAX_LIKE_STEPS, compileLike, matchLike }

/**
 * Parse `query` and evaluate it against `data`.
 *
 * A query with `~` or `!~` needs `regexEngine` in the options: an RE2
 * implementation such as `RE2JS` (recommended), a factory function, or
 * `'native'` for the built-in RegExp. See `Evaluator`.
 *
 * `maxLikeSteps` is the work limit for one LIKE/ILIKE comparison. The default
 * is `DEFAULT_MAX_LIKE_STEPS`; zero or less removes the limit.
 */
export function match(
    query,
    data,
    registry = null,
    { defaultTimezone = 'UTC', regexEngine = null, maxLikeSteps = null } = {},
) {
    const result = parse(query)
    const evaluator = new Evaluator(registry, { defaultTimezone, regexEngine, maxLikeSteps })
    const record = new Record(data)
    return evaluator.evaluate(result.root, record)
}
