import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const jsxContent = readFileSync(resolve(import.meta.dirname, '../src/FlyqlEditor.jsx'), 'utf-8')

describe('FlyqlEditor component', () => {
    describe('parameters', () => {
        it('does nothing when the options have the same contents', () => {
            expect(jsxContent).toContain(
                'if (!engine.setReferenceOptions({ parameters, interpolate, modifiers })) return',
            )
        })
    })

    describe('ARIA accessibility attributes', () => {
        it('textarea has role="combobox"', () => {
            expect(jsxContent).toContain('role="combobox"')
        })

        it('textarea has aria-label', () => {
            expect(jsxContent).toContain('aria-label={inputAriaLabel}')
            expect(jsxContent).toContain("'FlyQL query input'")
        })

        it('textarea has aria-expanded', () => {
            expect(jsxContent).toContain('aria-expanded')
        })

        it('textarea has aria-activedescendant', () => {
            expect(jsxContent).toContain('aria-activedescendant')
        })

        it('suggestion list has role="listbox"', () => {
            expect(jsxContent).toContain('role="listbox"')
        })

        it('suggestion items have role="option"', () => {
            expect(jsxContent).toContain('role="option"')
        })

        it('suggestion items have aria-selected', () => {
            expect(jsxContent).toContain('aria-selected')
        })

        it('panel body has aria-live="polite"', () => {
            expect(jsxContent).toContain('aria-live="polite"')
        })

        it('suggestion items have instance-scoped id for activedescendant', () => {
            expect(jsxContent).toContain("instanceId + '-suggestion-' + index")
        })
    })

    describe('DOM structure', () => {
        it('has highlight overlay pre element', () => {
            expect(jsxContent).toContain('flyql-editor__highlight')
            expect(jsxContent).toContain('dangerouslySetInnerHTML')
        })

        it('has transparent textarea for input', () => {
            expect(jsxContent).toContain('flyql-editor__input')
        })

        it('renders the panel through a portal to document.body', () => {
            expect(jsxContent).toContain('createPortal')
            expect(jsxContent).toContain('document.body')
        })

        it('applies flyql-dark class from dark prop', () => {
            expect(jsxContent).toContain('flyql-dark')
        })
    })

    describe('imperative API (forwardRef)', () => {
        it('uses forwardRef and useImperativeHandle', () => {
            expect(jsxContent).toContain('forwardRef')
            expect(jsxContent).toContain('useImperativeHandle')
        })

        it('exposes focus, blur, getQueryStatus, flushDiagnostics', () => {
            expect(jsxContent).toContain('getQueryStatus')
            expect(jsxContent).toContain('flushDiagnostics')
        })
    })

    describe('UX polish (undo + truncation + footer path)', () => {
        it('imports editor helpers from flyql/editor', () => {
            expect(jsxContent).toMatch(/import\s+\{[^}]*insertAtSelection[^}]*\}\s+from\s+'flyql\/editor'/)
        })

        it('uses insertAtSelection for undo-safe insert', () => {
            expect(jsxContent).toContain('insertAtSelection(')
        })

        it('truncates long labels in list rendering', () => {
            expect(jsxContent).toContain('truncateLabel(')
        })

        it('gates footer path via labelWasTruncated', () => {
            expect(jsxContent).toContain('labelWasTruncated(')
        })

        it('renders footer full-path span', () => {
            expect(jsxContent).toContain('flyql-panel__footer-path')
        })
    })

    describe('diagnostic description fallback', () => {
        it('guards the description span with diag.error && diag.error.description', () => {
            expect(jsxContent).toContain('flyql-panel__diagnostic-desc')
            expect(jsxContent).toContain('diag.error && diag.error.description')
        })
    })

    describe('IME composition handling', () => {
        it('tracks composition state on the engine', () => {
            expect(jsxContent).toContain('onCompositionStart')
            expect(jsxContent).toContain('onCompositionEnd')
            expect(jsxContent).toContain('engine.state.composing')
        })
    })
})

describe('prefix slot (icon + label)', () => {
    it('declares the label prop next to the icon render prop', () => {
        expect(jsxContent).toContain('icon = null,')
        expect(jsxContent).toContain("label = '',")
    })

    it('renders icon and label inside a single prefix element', () => {
        expect(jsxContent).toContain('className="flyql-editor__prefix"')
        expect(jsxContent).toContain('className="flyql-editor__icon"')
        expect(jsxContent).toContain('className="flyql-editor__label"')
    })

    it('drops the prefix entirely when there is neither icon nor label', () => {
        expect(jsxContent).toContain('{(showIcon || showLabel) && (')
        expect(jsxContent).toContain('const showIcon = icon !== false')
        expect(jsxContent).toContain('const showLabel =')
    })

    it('falls back to the built-in glyph and supports an icon render prop', () => {
        expect(jsxContent).toContain('icon === null || icon === true ? (')
        expect(jsxContent).toContain("typeof icon === 'function' ? (")
    })

    it('focuses the input when the prefix is clicked', () => {
        expect(jsxContent).toContain('textareaRef.current?.focus()')
    })

    it('lets a visible label be the accessible name of the input', () => {
        expect(jsxContent).toContain('aria-label={inputAriaLabel}')
        expect(jsxContent).toContain("typeof label === 'string' && label ? label : 'FlyQL query input'")
    })
})

describe('single-line mode (`multiline`)', () => {
    it('declares the prop, defaulting to multiline', () => {
        expect(jsxContent).toContain('multiline = true,')
    })

    it('marks the root so the CSS can stop the text wrapping', () => {
        expect(jsxContent).toContain("(multiline ? '' : ' flyql-editor--single-line')")
    })

    it('normalises the value on the way in, not in the key handler', () => {
        // paste, drop and IME never reach keydown
        expect(jsxContent).toContain('const newValue = readValue(e.target)')
        expect(jsxContent).toContain('function readValue(el) {')
        expect(jsxContent).toContain('if (multiline) return el.value')
    })

    it('collapses newlines to a space so the caret does not move', () => {
        expect(jsxContent).toContain("text.replace(/\\r\\n?|\\n/g, ' ')")
        expect(jsxContent).toContain('el.setSelectionRange(selectionStart, selectionEnd)')
    })
})

describe('Shift+Enter in single-line mode', () => {
    it('is blocked rather than inserting a break', () => {
        expect(jsxContent).toContain('if (!multiline) {')
        expect(jsxContent).toContain('e.preventDefault()')
    })
})

describe('clear button (`hasClear`)', () => {
    it('declares the props, off by default', () => {
        expect(jsxContent).toContain('hasClear = false,')
        expect(jsxContent).toContain("clearButtonLabel = 'Clear',")
    })

    it('renders only when there is something to clear', () => {
        expect(jsxContent).toContain('const showClear = hasClear && !!value')
        expect(jsxContent).toContain('{showClear && (')
    })

    it('sits outside the scrolling input, as a sibling of the container', () => {
        // anything inside the input would slide under the text in single-line mode
        const button = jsxContent.indexOf('className="flyql-editor__clear"')
        const container = jsxContent.indexOf('className="flyql-editor__container"')
        expect(button).toBeGreaterThan(container)
    })

    it('empties through the normal value path and returns focus', () => {
        expect(jsxContent).toContain("onChange?.('')")
        expect(jsxContent).toContain('ta.focus()')
        expect(jsxContent).toContain('setActivated(false)')
        expect(jsxContent).toContain('flushDiagnostics()')
    })

    it('keeps the mousedown from stealing focus before the click lands', () => {
        expect(jsxContent).toContain('onMouseDown={(e) => e.preventDefault()}')
    })

    it('carries an accessible name', () => {
        expect(jsxContent).toContain('aria-label={clearButtonLabel}')
    })
})

describe('panel placement (`panelContainer`)', () => {
    it('defaults to body', () => {
        expect(jsxContent).toContain('panelContainer = null,')
        expect(jsxContent).toContain('resolvePanelContainer()')
    })

    it('re-resolves the target on every render, degrading to body', () => {
        // a host overlay may mount after the editor, and a selector may match
        // nothing — neither should leave the panel portalled into nowhere
        expect(jsxContent).toContain('document.querySelector(panelContainer) || document.body')
        expect(jsxContent).toContain('return panelContainer || document.body')
    })

    it('marks the panel with a stable attribute for outside-click checks', () => {
        expect(jsxContent).toContain('data-flyql-panel')
    })
})
