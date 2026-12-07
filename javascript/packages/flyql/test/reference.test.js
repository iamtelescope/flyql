// Tests for the agent reference (`src/reference.js`).
//
// The same checks run in Go and Python against the same files:
//   docs/public/llms-full.txt            the full text, written by
//                                        reference/generate.py. Equality with
//                                        it in all three languages proves
//                                        that they return the same text.
//   tests-data/reference/examples.json   each example of the text
//   reference/limits.json                the size limits

import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

import {
    REFERENCE_SECTION_IDS,
    Transformer,
    TransformerRegistry,
    Type,
    parse,
    reference,
    referenceSection,
} from '../src/index.js'
import { parse as parseColumns } from '../src/columns/index.js'
import { REFERENCE_VERSION } from '../src/reference_generated.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..')
const read = (...parts) => fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf-8')

const FULL_TEXT = read('docs', 'public', 'llms-full.txt')
const EXAMPLES = JSON.parse(read('tests-data', 'reference', 'examples.json'))
const LIMITS = JSON.parse(read('reference', 'limits.json'))
const COLUMNS_CAPABILITIES = { transformers: true, renderers: true }
const byteLength = (text) => Buffer.byteLength(text, 'utf-8')

class FirstTransformer extends Transformer {
    get name() {
        return 'first'
    }

    get inputType() {
        return Type.Array
    }

    get outputType() {
        return Type.String
    }

    get description() {
        return 'Return the first item.'
    }

    sql(dialect, columnRef) {
        return columnRef
    }

    apply(value) {
        return value
    }
}

describe('agent reference', () => {
    it('returns the same text as the generated file', () => {
        expect(reference()).toBe(FULL_TEXT)
    })

    it('has the public section ids', () => {
        expect([...REFERENCE_SECTION_IDS]).toEqual(['filter', 'columns', 'dates', 'errors'])
        expect(Object.keys(LIMITS.sections)).toEqual([...REFERENCE_SECTION_IDS])
    })

    it('states the package version', () => {
        const pkg = JSON.parse(read('javascript', 'packages', 'flyql', 'package.json'))
        expect(REFERENCE_VERSION).toBe(pkg.version)
        expect(reference().startsWith(`# FlyQL ${pkg.version} reference\n`)).toBe(true)
    })

    for (const sectionId of ['filter', 'columns', 'dates', 'errors']) {
        it(`returns the section ${sectionId} with the header, in its size limit`, () => {
            const text = referenceSection(sectionId)
            const [header, , ...rest] = text.split('\n\n')
            const body = rest.join('\n\n')
            expect(header).toBe(`# FlyQL ${REFERENCE_VERSION} reference`)
            expect(body.startsWith(`## ${sectionId}\n`)).toBe(true)
            expect(FULL_TEXT.includes(body)).toBe(true)
            expect(byteLength(text)).toBeLessThanOrEqual(LIMITS.sections[sectionId])
        })
    }

    it('throws on an unknown section', () => {
        expect(() => referenceSection('nope')).toThrow("unknown reference section 'nope'")
        expect(() => referenceSection('toString')).toThrow('unknown reference section')
    })

    it('stays in the total size limit', () => {
        expect(byteLength(reference())).toBeLessThanOrEqual(LIMITS.total)
    })

    it('lists the transformers of a host registry', () => {
        const registry = new TransformerRegistry()
        registry.register(new FirstTransformer())

        const line = '- `first`: array -> string. Return the first item.'
        for (const text of [reference(registry), referenceSection('columns', registry)]) {
            expect(text).toContain(line)
            expect(text).not.toContain('- `upper`')
        }
        expect(reference()).toContain('- `upper`')
        expect(referenceSection('filter', registry)).toBe(referenceSection('filter'))
    })
})

describe('agent reference examples', () => {
    it.each(EXAMPLES.filter.valid)('filter example parses: %s', (query) => {
        expect(parse(query).root).toBeTruthy()
    })

    it.each(EXAMPLES.filter.invalid)('filter mistake fails: %s', (query) => {
        expect(() => parse(query)).toThrow()
    })

    it.each(EXAMPLES.columns.valid)('columns example parses: %s', (text) => {
        expect(parseColumns(text, COLUMNS_CAPABILITIES).length).toBeGreaterThan(0)
    })

    it.each(EXAMPLES.columns.invalid)('columns mistake fails: %s', (text) => {
        expect(() => parseColumns(text, COLUMNS_CAPABILITIES)).toThrow()
    })
})
