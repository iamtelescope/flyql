// The FlyQL reference for AI agents.
//
// The text is generated from `reference/reference.md.tmpl` at the repo root
// and is embedded in the package, so a host gets the reference of the FlyQL
// version that it uses. The text is the same in JavaScript, Go and Python.

import {
    REFERENCE_CONDITIONAL_LINES,
    REFERENCE_HEADER,
    REFERENCE_SECTIONS,
    TRANSFORMERS_TOKEN,
} from './reference_generated.js'
import { defaultRegistry } from './transformers/index.js'

/** The ids that `referenceSection` accepts, in the order of the text. */
export const REFERENCE_SECTION_IDS = Object.freeze(Object.keys(REFERENCE_SECTIONS))

const NOT_IN_FILTER = 'Not valid in a filter.'
const NOT_IN_COLUMNS = 'Not valid in a columns expression.'
// The id of the section whose examples are columns expressions.
const COLUMNS_SECTION = 'columns'

function renderTransformers(filterRegistry, columnsRegistry) {
    const names = new Set([...columnsRegistry.names(), ...filterRegistry.names()])
    const lines = []
    for (const name of [...names].sort()) {
        let transformer = columnsRegistry.get(name)
        let mark = ''
        if (!transformer) {
            transformer = filterRegistry.get(name)
            mark = NOT_IN_COLUMNS
        } else if (!filterRegistry.get(name)) {
            mark = NOT_IN_FILTER
        }
        if (!transformer) continue
        const args = transformer.argSchema.map((spec) => spec.type + (spec.required ? '' : '?')).join(', ')
        const signature = args ? `${name}(${args})` : name
        let line = `- \`${signature}\`: ${transformer.inputType} -> ${transformer.outputType}.`
        if (transformer.description) line += ` ${transformer.description}`
        if (mark) line += ` ${mark}`
        lines.push(line)
    }
    return lines.join('\n')
}

// Remove each line that needs a transformer that the registry does not have,
// and the empty line that would then follow a different empty line or be at
// the end of the text.
function dropLines(sectionId, text, registry) {
    const entries = REFERENCE_CONDITIONAL_LINES[sectionId]
    if (!entries || entries.length === 0) return text
    const conditional = new Map(entries)
    const kept = []
    for (const line of text.split('\n')) {
        const names = conditional.get(line)
        if (names && names.some((name) => !registry.get(name))) continue
        if (line === '' && kept.length > 0 && kept[kept.length - 1] === '') continue
        kept.push(line)
    }
    while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop()
    return kept.join('\n')
}

function registries(registry, options) {
    const filterRegistry = registry ?? defaultRegistry()
    return [filterRegistry, options?.columnsRegistry ?? filterRegistry]
}

function sectionText(sectionId, filterRegistry, columnsRegistry) {
    const registry = sectionId === COLUMNS_SECTION ? columnsRegistry : filterRegistry
    const text = dropLines(sectionId, REFERENCE_SECTIONS[sectionId], registry)
    if (!text.includes(TRANSFORMERS_TOKEN)) return text
    // A function as the replacement: `$` in a description stays literal.
    return text.replace(TRANSFORMERS_TOKEN, () => renderTransformers(filterRegistry, columnsRegistry))
}

/**
 * Return the full FlyQL reference as Markdown text.
 *
 * If `registry` is given, the text lists the transformers of that registry
 * in place of the built-in transformers, and has no example that uses a
 * transformer that the registry does not have.
 *
 * `options.columnsRegistry` is for a host that has one set of transformers
 * for filters and a different set for columns: it is the registry of the
 * transformers that a columns expression accepts, and `registry` is then the
 * registry for filters. The list has the transformers of the two registries,
 * and a transformer that is in only one of them has a mark.
 *
 * @param {import('./transformers/index.js').TransformerRegistry | null} [registry]
 * @param {{ columnsRegistry?: import('./transformers/index.js').TransformerRegistry | null }} [options]
 * @returns {string}
 */
export function reference(registry = null, options = {}) {
    const [filterRegistry, columnsRegistry] = registries(registry, options)
    const parts = [
        REFERENCE_HEADER,
        ...REFERENCE_SECTION_IDS.map((id) => sectionText(id, filterRegistry, columnsRegistry)),
    ]
    return parts.join('\n\n') + '\n'
}

/**
 * Return the header and one section of the reference.
 *
 * @param {string} sectionId one of `REFERENCE_SECTION_IDS`
 * @param {import('./transformers/index.js').TransformerRegistry | null} [registry]
 * @param {{ columnsRegistry?: import('./transformers/index.js').TransformerRegistry | null }} [options]
 * @returns {string}
 * @throws {Error} if `sectionId` is not a section id
 */
export function referenceSection(sectionId, registry = null, options = {}) {
    if (!Object.hasOwn(REFERENCE_SECTIONS, sectionId)) {
        throw new Error(`unknown reference section '${sectionId}' (valid: ${REFERENCE_SECTION_IDS.join(', ')})`)
    }
    const [filterRegistry, columnsRegistry] = registries(registry, options)
    return [REFERENCE_HEADER, sectionText(sectionId, filterRegistry, columnsRegistry)].join('\n\n') + '\n'
}
