// The FlyQL reference for AI agents.
//
// The text is generated from `reference/reference.md.tmpl` at the repo root
// and is embedded in the package, so a host gets the reference of the FlyQL
// version that it uses. The text is the same in JavaScript, Go and Python.

import { REFERENCE_HEADER, REFERENCE_SECTIONS, TRANSFORMERS_TOKEN } from './reference_generated.js'
import { defaultRegistry } from './transformers/index.js'

/** The ids that `referenceSection` accepts, in the order of the text. */
export const REFERENCE_SECTION_IDS = Object.freeze(Object.keys(REFERENCE_SECTIONS))

function renderTransformers(registry) {
    const lines = []
    for (const name of [...registry.names()].sort()) {
        const transformer = registry.get(name)
        if (!transformer) continue
        const args = transformer.argSchema.map((spec) => spec.type + (spec.required ? '' : '?')).join(', ')
        const signature = args ? `${name}(${args})` : name
        let line = `- \`${signature}\`: ${transformer.inputType} -> ${transformer.outputType}.`
        if (transformer.description) line += ` ${transformer.description}`
        lines.push(line)
    }
    return lines.join('\n')
}

function sectionText(sectionId, registry) {
    const text = REFERENCE_SECTIONS[sectionId]
    if (!text.includes(TRANSFORMERS_TOKEN)) return text
    // A function as the replacement: `$` in a description stays literal.
    return text.replace(TRANSFORMERS_TOKEN, () => renderTransformers(registry ?? defaultRegistry()))
}

/**
 * Return the full FlyQL reference as Markdown text.
 *
 * If `registry` is given, the text lists the transformers of that registry
 * in place of the built-in transformers.
 *
 * @param {import('./transformers/index.js').TransformerRegistry | null} [registry]
 * @returns {string}
 */
export function reference(registry = null) {
    const parts = [REFERENCE_HEADER, ...REFERENCE_SECTION_IDS.map((id) => sectionText(id, registry))]
    return parts.join('\n\n') + '\n'
}

/**
 * Return the header and one section of the reference.
 *
 * @param {string} sectionId one of `REFERENCE_SECTION_IDS`
 * @param {import('./transformers/index.js').TransformerRegistry | null} [registry]
 * @returns {string}
 * @throws {Error} if `sectionId` is not a section id
 */
export function referenceSection(sectionId, registry = null) {
    if (!Object.hasOwn(REFERENCE_SECTIONS, sectionId)) {
        throw new Error(`unknown reference section '${sectionId}' (valid: ${REFERENCE_SECTION_IDS.join(', ')})`)
    }
    return [REFERENCE_HEADER, sectionText(sectionId, registry)].join('\n\n') + '\n'
}
