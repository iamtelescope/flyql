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
import { defaultRegistry } from '../src/transformers/index.js'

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
        expect(referenceSection('dates', registry)).toBe(referenceSection('dates'))
    })

    it('has only the examples that the host registry permits', () => {
        const registry = new TransformerRegistry()
        registry.register(new FirstTransformer())

        const filterText = referenceSection('filter', registry)
        expect(filterText).not.toContain('message|lower')
        expect(filterText).toContain("level = 'error' and status >= 500")

        let columnsText = referenceSection('columns', registry)
        for (const absent of ['|upper', '|lower', '|len', '|split', 'count(*)']) {
            expect(columnsText).not.toContain(absent)
        }
        expect(columnsText).toContain('message msg          =>  message as msg')
        expect(columnsText).toContain('The output type of a step')

        const fullText = reference(registry)
        expect(fullText).not.toContain('\n\n\n')
        expect(fullText).not.toContain('@@')

        // A registry that has the transformers of an example keeps the example.
        registry.register(defaultRegistry().get('upper'))
        columnsText = referenceSection('columns', registry)
        expect(columnsText).toContain('message|upper as msg')
        expect(columnsText).not.toContain('message|lower|len as size')
    })

    it('marks the transformers that are in only one of two registries', () => {
        const upper = defaultRegistry().get('upper')
        const small = new TransformerRegistry()
        small.register(upper)
        const large = new TransformerRegistry()
        large.register(upper)
        large.register(new FirstTransformer())

        const first = '- `first`: array -> string. Return the first item.'
        let text = referenceSection('columns', small, { columnsRegistry: large })
        expect(text).toContain(`${first} Not valid in a filter.\n`)
        expect(text).not.toContain('Not valid in a columns expression.')
        const upperLine = text.split('\n').find((line) => line.startsWith('- `upper`'))
        expect(upperLine).not.toContain('Not valid')
        expect(text).toContain('message|upper as msg')
        expect(reference(small, { columnsRegistry: large })).toContain(`${first} Not valid in a filter.\n`)

        text = referenceSection('columns', large, { columnsRegistry: small })
        expect(text).toContain(`${first} Not valid in a columns expression.\n`)
        expect(text).not.toContain('Not valid in a filter.')

        const same = referenceSection('columns', small, { columnsRegistry: small })
        expect(same).toBe(referenceSection('columns', small))
        expect(same).not.toContain('Not valid')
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
