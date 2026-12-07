import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { formatKey, formatKeySegment, parseKey, parse } from '../../src/index.js'
import { parse as columnsParse } from '../../src/columns/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const FIXTURE_PATH = path.join(__dirname, '..', '..', '..', '..', '..', 'tests-data', 'core', 'key_format.json')
const CASES = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf-8')).tests

function queryKeys(text) {
    const keys = []
    const stack = [parse(text).root]
    while (stack.length > 0) {
        const node = stack.pop()
        if (!node) continue
        if (node.expression) keys.push(node.expression.key.segments)
        stack.push(node.left, node.right)
    }
    return keys
}

function columnsKeys(text) {
    return columnsParse(text, { transformers: true }).map((col) => col.segments)
}

function expectRoundTrip(segments) {
    const text = formatKey(segments)
    expect(parseKey(text).segments).toEqual(segments)
    for (const query of [`${text} = 1`, `${text}=1`, `a=1 and ${text}=1`]) {
        expect(queryKeys(query), query).toContainEqual(segments)
    }
    for (const columns of [text, `${text}|upper as x`, `a, ${text} as y`]) {
        expect(columnsKeys(columns), columns).toContainEqual(segments)
    }
}

// A small deterministic generator: the test must give the same cases each run.
function makeRandom(seed) {
    let state = seed >>> 0
    return (limit) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state % limit
    }
}

describe('Key builder (shared fixtures)', () => {
    for (const tc of CASES) {
        it(tc.name, () => {
            expect(formatKey(tc.segments)).toBe(tc.expected)
            for (const segment of tc.segments) {
                expect(formatKeySegment(segment)).toBe(formatKey([segment]))
            }
            if (tc.segments.length > 0) {
                expectRoundTrip(tc.segments)
            }
        })
    }
})

describe('Key builder (round trip of random segments)', () => {
    it('parses each built key back to the same segments', () => {
        const alphabet = [
            ...'ab1_-/:@. \'"\\\n\t\r|,=()><!~%*[]#$&;{}`?+^',
            'д',
            '😀',
            'é',
            '\x00',
            '\x1f',
            'not',
            'and',
            'in',
        ]
        const random = makeRandom(20261206)
        for (let n = 0; n < 3000; n++) {
            const segments = []
            const count = 1 + random(4)
            for (let i = 0; i < count; i++) {
                let segment = ''
                for (let j = random(7); j > 0; j--) {
                    segment += alphabet[random(alphabet.length)]
                }
                segments.push(segment)
            }
            expectRoundTrip(segments)
        }
    })
})
