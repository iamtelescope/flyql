import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const EDITOR_DIR = resolve(import.meta.dirname, '../src')
const vueContent = readFileSync(resolve(EDITOR_DIR, 'FlyqlColumns.vue'), 'utf-8')

describe('FlyqlColumns component', () => {
    describe('export and import (AC #1)', () => {
        it('is exported from editor index', () => {
            const indexContent = readFileSync(resolve(EDITOR_DIR, 'index.js'), 'utf-8')
            expect(indexContent).toContain('FlyqlColumns')
            expect(indexContent).toContain('ColumnsEngine')
        })

        it('is a valid Vue SFC', () => {
            expect(vueContent).toContain('<template>')
            expect(vueContent).toContain('<script setup>')
            expect(vueContent).toContain('defineProps')
        })
    })

    describe('parameters', () => {
        it('does nothing when the options have the same contents', () => {
            expect(vueContent).toContain(
                'if (!engine.setReferenceOptions({ parameters, interpolate, modifiers })) return',
            )
        })
    })

    describe('props and emits', () => {
        it('accepts modelValue for v-model', () => {
            expect(vueContent).toContain('modelValue: { type: String')
        })

        it('accepts columns prop', () => {
            expect(vueContent).toContain('columns: { type: Object')
        })

        it('accepts registry prop', () => {
            expect(vueContent).toContain('registry: { type: Object')
        })

        it('accepts rendererRegistry prop', () => {
            expect(vueContent).toContain('rendererRegistry: { type: Object')
        })

        it('threads rendererRegistry into engine options', () => {
            expect(vueContent).toContain('engineOpts.rendererRegistry = props.rendererRegistry')
        })

        it('reactive watcher on rendererRegistry prop', () => {
            expect(vueContent).toContain('engine.setRendererRegistry')
        })

        it('accepts placeholder prop', () => {
            expect(vueContent).toContain('placeholder: { type: String')
        })

        it('accepts debug prop', () => {
            expect(vueContent).toContain('debug: { type: Boolean')
        })

        it('emits update:modelValue', () => {
            expect(vueContent).toContain("'update:modelValue'")
        })

        it('emits update:parsed', () => {
            expect(vueContent).toContain("'update:parsed'")
        })

        it('emits submit', () => {
            expect(vueContent).toContain("'submit'")
        })
    })

    describe('uses ColumnsEngine (not EditorEngine)', () => {
        it('imports ColumnsEngine from flyql/editor', () => {
            expect(vueContent).toContain("import { ColumnsEngine } from 'flyql/editor'")
        })

        it('does not import EditorEngine', () => {
            expect(vueContent).not.toMatch(/import\s+\{[^}]*\bEditorEngine\b[^}]*\}\s+from\s+'flyql\/editor'/)
        })
    })

    describe('syntax highlighting (AC #4)', () => {
        it('has highlight overlay pre element', () => {
            expect(vueContent).toContain('flyql-columns__highlight')
            expect(vueContent).toContain('v-html="highlightedHtml"')
        })

        it('has transparent textarea for input', () => {
            expect(vueContent).toContain('flyql-columns__input')
        })
    })

    describe('suggestion panel (AC #2, #3)', () => {
        it('has suggestion panel with badge', () => {
            expect(vueContent).toContain('flyql-panel__badge')
        })

        it('shows C badge for columns', () => {
            expect(vueContent).toContain("return 'C'")
        })

        it('shows T badge for transformers', () => {
            expect(vueContent).toContain("return 'T'")
        })
    })

    describe('ARIA accessibility (AC #6)', () => {
        it('textarea has aria-label', () => {
            expect(vueContent).toContain(':aria-label="inputAriaLabel"')
            expect(vueContent).toContain("'FlyQL columns expression input'")
        })

        it('textarea has role="combobox"', () => {
            expect(vueContent).toContain('role="combobox"')
        })

        it('textarea has aria-expanded', () => {
            expect(vueContent).toContain('aria-expanded')
        })

        it('textarea has aria-activedescendant', () => {
            expect(vueContent).toContain('aria-activedescendant')
        })

        it('suggestion list has role="listbox"', () => {
            expect(vueContent).toContain('role="listbox"')
        })

        it('suggestion items have role="option"', () => {
            expect(vueContent).toContain('role="option"')
        })

        it('panel body has aria-live="polite"', () => {
            expect(vueContent).toContain('aria-live="polite"')
        })
    })

    describe('keyboard handling (AC #6)', () => {
        it('handles ArrowUp', () => {
            expect(vueContent).toContain("e.key === 'ArrowUp'")
        })

        it('handles ArrowDown', () => {
            expect(vueContent).toContain("e.key === 'ArrowDown'")
        })

        it('handles Enter for suggestion accept', () => {
            expect(vueContent).toContain("e.key === 'Enter'")
        })

        it('handles Escape to dismiss', () => {
            expect(vueContent).toContain("e.key === 'Escape'")
        })

        it('handles Tab for suggestion accept', () => {
            expect(vueContent).toContain("e.key === 'Tab'")
        })

        it('handles Ctrl+Enter for submit', () => {
            expect(vueContent).toContain("emit('submit')")
        })
    })

    describe('CSS theming (styles unified in flyql.css)', () => {
        const cssContent = readFileSync(resolve(EDITOR_DIR, 'flyql.css'), 'utf-8')

        it('has no SFC style blocks (styles live in flyql.css)', () => {
            expect(vueContent).not.toContain('<style')
        })

        it('component styles use --flyql-bg variable', () => {
            expect(cssContent).toContain('.flyql-columns')
            expect(cssContent).toContain('var(--flyql-bg)')
        })

        it('component styles use --flyql-border variable', () => {
            expect(cssContent).toContain('var(--flyql-border)')
        })

        it('has own icon (grid, not search)', () => {
            expect(vueContent).toContain('flyql-columns__icon')
            expect(vueContent).toContain('<rect')
        })

        it('has highlight token CSS classes', () => {
            expect(cssContent).toContain('.flyql-col-column')
            expect(cssContent).toContain('.flyql-col-operator')
            expect(cssContent).toContain('.flyql-col-transformer')
            expect(cssContent).toContain('.flyql-col-argument')
            expect(cssContent).toContain('.flyql-col-alias')
            expect(cssContent).toContain('.flyql-col-error')
        })
    })

    describe('parsed output (AC #5)', () => {
        it('exposes getParsedColumns', () => {
            expect(vueContent).toContain('getParsedColumns')
        })

        it('emits parsed on input', () => {
            expect(vueContent).toContain('emitParsed()')
        })
    })

    describe('diagnostics panel', () => {
        it('emits diagnostics event', () => {
            expect(vueContent).toContain("'diagnostics'")
        })

        it('has diagnostics panel container', () => {
            expect(vueContent).toContain('flyql-panel__diagnostics')
        })

        it('references hoveredDiagIndex', () => {
            expect(vueContent).toContain('hoveredDiagIndex')
        })

        it('has mouseenter/mouseleave for diagnostic items', () => {
            expect(vueContent).toContain('@mouseenter="hoveredDiagIndex = idx"')
            expect(vueContent).toContain('@mouseleave="hoveredDiagIndex = -1"')
        })

        it('has diagnostic bullet and message spans', () => {
            expect(vueContent).toContain('flyql-panel__diagnostic-bullet')
            expect(vueContent).toContain('flyql-panel__diagnostic-msg')
        })
    })

    describe('UX polish (undo + truncation + footer path)', () => {
        it('imports editor helpers from flyql/editor', () => {
            expect(vueContent).toMatch(/import\s+\{[^}]*insertAtSelection[^}]*\}\s+from\s+'flyql\/editor'/)
        })

        it('uses insertAtSelection for undo-safe insert', () => {
            expect(vueContent).toContain('insertAtSelection(')
        })

        it('truncates long labels in list rendering', () => {
            expect(vueContent).toContain('truncateLabel(')
        })

        it('gates footer path via labelWasTruncated', () => {
            expect(vueContent).toContain('labelWasTruncated(')
        })

        it('renders footer full-path span', () => {
            expect(vueContent).toContain('flyql-panel__footer-path')
        })

        it('applies truncateLabel before highlightMatch in list rendering (F19)', () => {
            expect(vueContent).toContain('highlightMatch(item.displayLabel || truncateLabel(item.label), item.label)')
        })
    })

    describe('diagnostic description fallback (AC 16)', () => {
        it('guards the description span with diag.error && diag.error.description', () => {
            expect(vueContent).toContain('flyql-panel__diagnostic-desc')
            expect(vueContent).toContain('diag.error && diag.error.description')
        })
    })
})

describe('prefix slot (icon + label)', () => {
    it('declares the label and icon props', () => {
        expect(vueContent).toContain("label: { type: String, default: '' },")
        expect(vueContent).toContain('icon: { type: [String, Object, Function, Boolean], default: null },')
    })

    it('renders icon and label inside a single prefix element', () => {
        expect(vueContent).toContain('class="flyql-columns__prefix"')
        expect(vueContent).toContain('class="flyql-columns__icon"')
        expect(vueContent).toContain('class="flyql-columns__label"')
    })

    it('keeps the icon slot and adds a label slot', () => {
        expect(vueContent).toContain('<slot name="icon">')
        expect(vueContent).toContain('<slot name="label">')
    })

    it('drops the prefix entirely when there is neither icon nor label', () => {
        expect(vueContent).toContain('v-if="$slots.icon || icon !== false || $slots.label || label"')
        expect(vueContent).toContain('v-if="$slots.icon || icon !== false"')
        expect(vueContent).toContain('v-if="$slots.label || label"')
    })

    it('reads $slots in the template rather than a computed over useSlots', () => {
        // The slots object is not reactive: a computed over it would go stale
        // when the parent toggles a conditional slot on or off.
        expect(vueContent).not.toContain('useSlots')
    })

    it('renders a string icon as text and any other value as a component', () => {
        expect(vueContent).toContain(':is="iconComponent"')
        expect(vueContent).toContain('{{ iconText }}')
        expect(vueContent).toContain(
            "const iconText = computed(() => (typeof props.icon === 'string' ? props.icon : ''))",
        )
    })

    it('focuses the input when the prefix is clicked', () => {
        expect(vueContent).toContain('@mousedown.prevent="focus"')
    })

    it('lets a visible label be the accessible name of the input', () => {
        expect(vueContent).toContain(':aria-label="inputAriaLabel"')
        expect(vueContent).toContain(
            "const inputAriaLabel = computed(() => props.label || 'FlyQL columns expression input')",
        )
    })
})

describe('single-line mode (`multiline`)', () => {
    it('declares the prop, defaulting to multiline', () => {
        expect(vueContent).toContain('multiline: { type: Boolean, default: true },')
    })

    it('marks the root so the CSS can stop the text wrapping', () => {
        expect(vueContent).toContain("'flyql-columns--single-line': !multiline,")
    })

    it('normalises the value on the way in, not in the key handler', () => {
        // paste, drop and IME never reach keydown
        expect(vueContent).toContain('const value = readValue(e.target)')
        expect(vueContent).toContain('function readValue(el) {')
        expect(vueContent).toContain('if (props.multiline) return el.value')
    })

    it('collapses newlines to a space so the caret does not move', () => {
        expect(vueContent).toContain("return text.replace(/\\r\\n?|\\n/g, ' ')")
        expect(vueContent).toContain('el.setSelectionRange(selectionStart, selectionEnd)')
    })
})

describe('clear button (`hasClear`)', () => {
    it('declares the props, off by default', () => {
        expect(vueContent).toContain('hasClear: { type: Boolean, default: false },')
        expect(vueContent).toContain("clearButtonLabel: { type: String, default: 'Clear' },")
    })

    it('renders only when there is something to clear', () => {
        expect(vueContent).toContain('const showClear = computed(() => props.hasClear && !!props.modelValue)')
        expect(vueContent).toContain('v-if="showClear"')
    })

    it('sits outside the scrolling input, as a sibling of the container', () => {
        // anything inside the input would slide under the text in single-line mode
        const button = vueContent.indexOf('class="flyql-columns__clear"')
        const container = vueContent.indexOf('class="flyql-columns__container"')
        expect(button).toBeGreaterThan(container)
    })

    it('empties through the normal value path and returns focus', () => {
        expect(vueContent).toContain("emit('update:modelValue', '')")
        expect(vueContent).toContain('ta.focus()')
        expect(vueContent).toContain('activated.value = false')
        expect(vueContent).toContain('flushDiagnostics()')
    })

    it('keeps the mousedown from stealing focus before the click lands', () => {
        expect(vueContent).toContain('@mousedown.prevent')
    })

    it('carries an accessible name', () => {
        expect(vueContent).toContain(':aria-label="clearButtonLabel"')
    })
})

describe('panel placement (`panelContainer`)', () => {
    it('defaults to body', () => {
        expect(vueContent).toContain("panelContainer: { type: [String, Object], default: 'body' },")
        expect(vueContent).toContain('<Teleport :to="panelTarget">')
    })

    it('re-resolves the target on every open', () => {
        // a host overlay may mount after the editor; Teleport otherwise
        // resolves once at mount and throws on a missing target
        expect(vueContent).toContain('void focused.value')
        expect(vueContent).toContain('void activated.value')
    })

    it('degrades to body when a selector matches nothing', () => {
        expect(vueContent).toContain("document.querySelector(target)) || 'body'")
    })

    it('marks the panel with a stable attribute for outside-click checks', () => {
        expect(vueContent).toContain('data-flyql-panel')
    })
})
