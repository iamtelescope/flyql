<template>
    <div
        class="flyql-columns"
        :class="{
            'flyql-columns--focused': focused,
            'flyql-columns--single-line': !multiline,
            'flyql-dark': dark,
        }"
        ref="editorRoot"
    >
        <span
            v-if="$slots.icon || icon !== false || $slots.label || label"
            class="flyql-columns__prefix"
            @mousedown.prevent="focus"
        >
            <span v-if="$slots.icon || icon !== false" class="flyql-columns__icon">
                <slot name="icon">
                    <component v-if="iconComponent" :is="iconComponent" />
                    <template v-else-if="iconText">{{ iconText }}</template>
                    <svg
                        v-else
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    >
                        <rect x="3" y="3" width="7" height="7" />
                        <rect x="14" y="3" width="7" height="7" />
                        <rect x="3" y="14" width="7" height="7" />
                        <rect x="14" y="14" width="7" height="7" />
                    </svg>
                </slot>
            </span>
            <span v-if="$slots.label || label" class="flyql-columns__label">
                <slot name="label">{{ label }}</slot>
            </span>
        </span>
        <div class="flyql-columns__container" ref="containerRef">
            <pre class="flyql-columns__highlight" ref="highlightRef" v-html="highlightedHtml" aria-hidden="true"></pre>
            <textarea
                class="flyql-columns__input"
                ref="textareaRef"
                rows="1"
                :value="modelValue"
                :placeholder="placeholder"
                @input="onInput"
                @keydown="onKeydown"
                @focus="onFocus"
                @blur="onBlur"
                @scroll="onScroll"
                @click="onCursorMove"
                @paste="onPaste"
                @compositionstart="engine.state.composing = true"
                @compositionend="onCompositionEnd"
                spellcheck="false"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                :aria-label="inputAriaLabel"
                role="combobox"
                :aria-expanded="focused && activated && suggestions.length > 0"
                :aria-activedescendant="
                    focused && activated && suggestions.length > 0
                        ? instanceId + '-suggestion-' + selectedIndex
                        : undefined
                "
            ></textarea>
        </div>
        <button
            v-if="showClear"
            type="button"
            class="flyql-columns__clear"
            :aria-label="clearButtonLabel"
            :title="clearButtonLabel"
            @mousedown.prevent
            @click="handleClear"
        >
            <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
            >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
        </button>
        <!-- Suggestion panel -->
        <Teleport :to="panelTarget">
            <div
                v-if="focused && activated"
                ref="panelRef"
                data-flyql-panel
                class="flyql-panel"
                :class="{ 'flyql-dark': dark }"
                @mousedown.prevent="onPanelMousedown"
                :style="panelStyle"
            >
                <div v-if="debug" class="flyql-panel__header flyql-panel__debug">
                    <span v-if="context"
                        >state={{ context.state }} expecting={{ context.expecting }} col={{ context.column }} mod={{
                            context.transformer
                        }}</span
                    >
                    <span v-else>no context</span>
                </div>
                <div class="flyql-panel__header">
                    Suggestions
                    <span
                        v-if="isLoading && suggestions.length > 0"
                        class="flyql-panel__spinner flyql-panel__spinner--inline"
                    ></span>
                </div>
                <div class="flyql-panel__body" aria-live="polite">
                    <div v-if="isLoading && suggestions.length === 0" class="flyql-panel__loading">
                        <slot name="loading">
                            <span class="flyql-panel__spinner"></span>
                        </slot>
                    </div>
                    <ul v-if="suggestions.length > 0" ref="listRef" class="flyql-panel__list" role="listbox">
                        <li
                            v-for="(item, index) in suggestions"
                            :key="index"
                            :id="instanceId + '-suggestion-' + index"
                            :ref="(el) => setItemRef(el, index)"
                            class="flyql-panel__item"
                            :class="{ 'flyql-panel__item--active': index === selectedIndex }"
                            :aria-selected="index === selectedIndex"
                            role="option"
                            @click="onSuggestionSelect(index)"
                        >
                            <span class="flyql-panel__badge" :class="'flyql-panel__badge--' + item.type">
                                {{ badgeText(item.type) }}
                            </span>
                            <span
                                class="flyql-panel__label"
                                v-html="highlightMatch(item.displayLabel || truncateLabel(item.label), item.label)"
                            ></span>
                            <span v-if="item.detail" class="flyql-panel__detail">{{ item.detail }}</span>
                        </li>
                    </ul>
                    <div v-if="!isLoading && suggestions.length === 0 && message" class="flyql-panel__message">
                        {{ message }}
                    </div>
                    <div v-if="!isLoading && suggestions.length === 0 && !message" class="flyql-panel__empty">
                        No suggestions
                    </div>
                </div>
                <div
                    v-if="diagnostics.length > 0"
                    class="flyql-panel__diagnostics"
                    @mousedown.stop="panelInteracting = true"
                    @mouseup="panelInteracting = false"
                >
                    <div class="flyql-panel__header">Diagnostics</div>
                    <div
                        v-for="(diag, idx) in diagnostics"
                        :key="idx"
                        :class="['flyql-panel__diagnostic-item', 'flyql-panel__diagnostic-item--' + diag.severity]"
                        @mouseenter="hoveredDiagIndex = idx"
                        @mouseleave="hoveredDiagIndex = -1"
                    >
                        <span
                            class="flyql-panel__diagnostic-bullet"
                            :class="'flyql-panel__diagnostic-bullet--' + diag.severity"
                        ></span>
                        <div class="flyql-panel__diagnostic-body">
                            <span class="flyql-panel__diagnostic-msg">{{ diag.message }}</span>
                            <span v-if="diag.error && diag.error.description" class="flyql-panel__diagnostic-desc">{{
                                diag.error.description
                            }}</span>
                        </div>
                    </div>
                </div>
                <div
                    v-if="shouldShowInfo"
                    class="flyql-panel__info"
                    @mousedown.stop="panelInteracting = true"
                    @mouseup="panelInteracting = false"
                >
                    <div class="flyql-panel__header">
                        <template v-if="selectedInfo.infoKind === 'column'">Column info</template>
                        <template v-else-if="selectedInfo.infoKind === 'transformer'">Transformer info</template>
                        <template v-else-if="selectedInfo.infoKind === 'renderer'">Renderer info</template>
                        <template v-else>Info</template>
                    </div>
                    <div class="flyql-panel__footer">
                        <template v-if="selectedInfo.infoKind === 'transformer'">
                            <div class="flyql-panel__footer-row">
                                <span class="flyql-panel__footer-signature">
                                    {{ selectedInfo.label }}({{ signatureArgs(selectedInfo.args) }})
                                </span>
                                <span class="flyql-panel__footer-types">
                                    {{ selectedInfo.inputType }} → {{ selectedInfo.outputType }}
                                </span>
                            </div>
                            <div v-if="selectedInfo.description" class="flyql-panel__footer-desc">
                                {{ selectedInfo.description }}
                            </div>
                        </template>
                        <template v-else-if="selectedInfo.infoKind === 'renderer'">
                            <div class="flyql-panel__footer-row">
                                <span class="flyql-panel__footer-signature">
                                    {{ selectedInfo.label }}({{ signatureArgs(selectedInfo.args) }})
                                </span>
                            </div>
                            <div v-if="selectedInfo.description" class="flyql-panel__footer-desc">
                                {{ selectedInfo.description }}
                            </div>
                        </template>
                        <template v-else>
                            <div class="flyql-panel__footer-row">
                                <span
                                    class="flyql-panel__footer-path"
                                    v-html="highlightMatch(selectedInfo.label)"
                                ></span>
                            </div>
                            <div v-if="selectedInfo.description" class="flyql-panel__footer-desc">
                                {{ selectedInfo.description }}
                            </div>
                        </template>
                    </div>
                </div>
            </div>
        </Teleport>
    </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { ColumnsEngine } from 'flyql/editor'
import { insertAtSelection, truncateLabel, labelWasTruncated, signatureArgs } from 'flyql/editor'
import './flyql.css'

const props = defineProps({
    modelValue: { type: String, default: '' },
    columns: { type: Object, default: null },
    capabilities: { type: Object, default: null },
    onKeyDiscovery: { type: Function, default: null },
    placeholder: { type: String, default: '' },
    autofocus: { type: Boolean, default: false },
    debug: { type: Boolean, default: false },
    dark: { type: Boolean, default: false },
    registry: { type: Object, default: null },
    rendererRegistry: { type: Object, default: null },
    parameters: { type: Array, default: null },
    interpolate: { type: Boolean, default: false },
    modifiers: { type: Array, default: null },
    label: { type: String, default: '' },
    icon: { type: [String, Object, Function, Boolean], default: null },
    multiline: { type: Boolean, default: true },
    hasClear: { type: Boolean, default: false },
    clearButtonLabel: { type: String, default: 'Clear' },
    panelContainer: { type: [String, Object], default: 'body' },
})

// Prefix slot (icon + label). `icon`: null/true renders the built-in glyph,
// `false` drops the icon entirely, a string renders as text (an emoji, say),
// and anything else is rendered as a component. The `icon`/`label` slots take
// precedence over the props when both are supplied — the template reads
// `$slots` directly because the slots object is not reactive.
const showClear = computed(() => props.hasClear && !!props.modelValue)

// The panel's portal target. Resolved on every open rather than once at mount,
// so a host overlay that mounts after the editor is still picked up, and a
// selector that matches nothing degrades to <body> instead of throwing.
const panelTarget = computed(() => {
    void focused.value
    void activated.value
    const target = props.panelContainer
    if (typeof target === 'string') {
        return (typeof document !== 'undefined' && document.querySelector(target)) || 'body'
    }
    return target || 'body'
})

const iconComponent = computed(() =>
    props.icon && typeof props.icon !== 'string' && typeof props.icon !== 'boolean' ? props.icon : null,
)
const iconText = computed(() => (typeof props.icon === 'string' ? props.icon : ''))

// A visible text label is the field's accessible name; a slot label falls back
// to the generic one, since its rendered text is not readable from here.
const inputAriaLabel = computed(() => props.label || 'FlyQL columns expression input')

const emit = defineEmits([
    'update:modelValue',
    'update:parsed',
    'submit',
    'parse-error',
    'focus',
    'blur',
    'diagnostics',
])

const isLoading = ref(false)

const engineOpts = {
    onKeyDiscovery: props.onKeyDiscovery,
    parameters: props.parameters,
    interpolate: props.interpolate,
    modifiers: props.modifiers,
    onLoadingChange: (loading) => {
        isLoading.value = loading
    },
}
if (props.capabilities) {
    engineOpts.capabilities = props.capabilities
}
if (props.registry) {
    engineOpts.registry = props.registry
}
if (props.rendererRegistry) {
    engineOpts.rendererRegistry = props.rendererRegistry
}
const engine = new ColumnsEngine(props.columns, engineOpts)

const instanceId = 'flyql-cols-' + Math.random().toString(36).substring(2, 8)

const textareaRef = ref(null)
const highlightRef = ref(null)
const containerRef = ref(null)
const editorRoot = ref(null)
const listRef = ref(null)
const focused = ref(false)
const activated = ref(false)
const panelRef = ref(null)
const panelLeft = ref(0)
const panelTop = ref(0)

const suggestions = ref([])
const selectedIndex = ref(0)
const message = ref('')
const stateLabel = ref('')
const context = ref(null)
const footerInfo = ref(null)
const lastParseError = ref(null)
const diagnostics = ref([])
const hoveredDiagIndex = ref(-1)
let panelInteracting = false

const panelStyle = computed(() => ({
    left: panelLeft.value + 'px',
    top: panelTop.value + 'px',
}))

function highlightMatch(label, originalLabel = null) {
    return engine.highlightMatch(label, originalLabel)
}

const selectedFullLabel = computed(() => {
    const item = suggestions.value[selectedIndex.value]
    if (!item || !item.label) return ''
    return labelWasTruncated(item.label) ? item.label : ''
})

const selectedInfo = ref(null)
const shouldShowInfo = computed(() => {
    const info = selectedInfo.value
    if (!info) return false
    if (info.infoKind === 'transformer' || info.infoKind === 'renderer') return true
    const item = suggestions.value[selectedIndex.value]
    const shortened = item && item.displayLabel && item.displayLabel !== item.label
    return shortened || labelWasTruncated(info.label) || !!info.description
})

// Diagnostics are debounced on the typing path so squiggles/panels don't
// flash the moment a keystroke is incomplete. Decisive actions (suggestion
// accept, prop change, blur, external flush) bypass the delay.
//
// A second longer timer (IDLE) re-runs diagnostics with includeEof=true,
// so EOF-suppressed errors (unclosed `(`, `"` …) eventually surface once
// the user truly pauses. Both timers reset on every keystroke.
const DIAG_DEBOUNCE_MS = 400
const DIAG_IDLE_MS = 2000
let diagTimer = null
let diagIdleTimer = null

function _publishDiagnostics(opts = {}) {
    engine.getDiagnostics(opts)
    diagnostics.value = engine.diagnostics
    emit('diagnostics', engine.diagnostics)
}

function scheduleDiagnostics() {
    if (diagTimer) clearTimeout(diagTimer)
    if (diagIdleTimer) clearTimeout(diagIdleTimer)
    diagTimer = setTimeout(() => {
        diagTimer = null
        _publishDiagnostics()
    }, DIAG_DEBOUNCE_MS)
    diagIdleTimer = setTimeout(() => {
        diagIdleTimer = null
        _publishDiagnostics({ includeEof: true })
    }, DIAG_IDLE_MS)
}

function flushDiagnostics() {
    if (diagTimer) {
        clearTimeout(diagTimer)
        diagTimer = null
    }
    if (diagIdleTimer) {
        clearTimeout(diagIdleTimer)
        diagIdleTimer = null
    }
    _publishDiagnostics()
}

function syncFromEngine() {
    suggestions.value = engine.suggestions
    selectedIndex.value = engine.state.selectedIndex
    message.value = engine.message
    stateLabel.value = engine.getStateLabel()
    context.value = engine.context
    footerInfo.value = engine.getFooterInfo()
    // diagnostics.value is managed by schedule/flushDiagnostics (debounced).
    // Don't sync here — would defeat the delay on typing paths.
    selectedInfo.value = engine.getSelectedInfo()

    const currentError = engine.getParseError()
    if (currentError !== lastParseError.value) {
        lastParseError.value = currentError
        emit('parse-error', currentError)
    }
}

function emitParsed() {
    const parsed = engine.getParsedColumns()
    emit('update:parsed', parsed)
}

const highlightedHtml = computed(() => {
    return engine.getHighlightTokens(props.modelValue, diagnostics.value, hoveredDiagIndex.value)
})

function updatePanelPosition(ctx) {
    const ta = textareaRef.value
    if (!ta || !ctx) return

    const range = engine.getInsertRange(ctx, ta.value)
    const textBeforeToken = ta.value.substring(0, range.start)

    const mirror = document.createElement('div')
    const style = getComputedStyle(ta)

    mirror.style.position = 'absolute'
    mirror.style.visibility = 'hidden'
    mirror.style.whiteSpace = 'pre-wrap'
    mirror.style.wordWrap = 'break-word'
    mirror.style.overflowWrap = 'break-word'
    mirror.style.width = style.width
    mirror.style.fontFamily = style.fontFamily
    mirror.style.fontSize = style.fontSize
    mirror.style.lineHeight = style.lineHeight
    mirror.style.padding = style.padding
    mirror.style.border = style.border
    mirror.style.boxSizing = style.boxSizing
    mirror.style.letterSpacing = style.letterSpacing
    mirror.style.tabSize = style.tabSize

    const textNode = document.createTextNode(textBeforeToken)
    const span = document.createElement('span')
    span.textContent = '|'

    mirror.appendChild(textNode)
    mirror.appendChild(span)
    document.body.appendChild(mirror)

    try {
        const spanRect = span.getBoundingClientRect()
        const mirrorRect = mirror.getBoundingClientRect()
        const taRect = ta.getBoundingClientRect()
        const cursorLeft = taRect.left + (spanRect.left - mirrorRect.left) - ta.scrollLeft
        const panelWidth = panelRef.value?.offsetWidth || 600
        const viewportWidth = document.documentElement.clientWidth
        if (cursorLeft + panelWidth > viewportWidth) {
            panelLeft.value = Math.max(0, cursorLeft - panelWidth)
        } else {
            panelLeft.value = cursorLeft
        }
        const panelHeight = panelRef.value?.offsetHeight || 280
        const spaceBelow = window.innerHeight - taRect.bottom - 4
        if (spaceBelow < panelHeight && taRect.top > panelHeight) {
            panelTop.value = taRect.top - panelHeight - 4
        } else {
            panelTop.value = taRect.bottom + 4
        }
    } finally {
        document.body.removeChild(mirror)
    }
}

async function triggerSuggestions() {
    const ta = textareaRef.value
    if (!ta) return
    engine.setQuery(ta.value)
    engine.setCursorPosition(ta.selectionStart)
    try {
        const { ctx, seq } = await engine.updateSuggestions()
        if (engine.isStale(seq)) return
        scheduleDiagnostics()
        syncFromEngine()
        nextTick(() => {
            updatePanelPosition(ctx)
        })
    } catch {
        scheduleDiagnostics()
        syncFromEngine()
    }
}

function onCursorMove() {
    activated.value = true
    setTimeout(() => {
        triggerSuggestions()
    }, 0)
}

// Single-line mode collapses newlines rather than stripping them: a space is
// one character wide too, so the caret does not jump when a pasted value is
// rewritten under it.
function collapseNewlines(text) {
    return text.replace(/\r\n?|\n/g, ' ')
}

// Everything the user can put in the field arrives through `input` — typing,
// paste, drop and IME commit — so single-line normalisation belongs here
// rather than in the key handler, which paste never reaches.
function readValue(el) {
    if (props.multiline) return el.value
    const collapsed = collapseNewlines(el.value)
    if (collapsed !== el.value) {
        const { selectionStart, selectionEnd } = el
        el.value = collapsed
        el.setSelectionRange(selectionStart, selectionEnd)
    }
    return collapsed
}

function handleClear() {
    const ta = textareaRef.value
    emit('update:modelValue', '')
    engine.setQuery('')
    activated.value = false
    if (ta) {
        ta.value = ''
        ta.focus()
        ta.setSelectionRange(0, 0)
    }
    nextTick(() => {
        autoResize()
        flushDiagnostics()
    })
}

function onInput(e) {
    activated.value = true
    const value = readValue(e.target)
    emit('update:modelValue', value)
    if (engine.state.composing) return
    nextTick(() => {
        autoResize()
        triggerSuggestions()
        emitParsed()
    })
}

function onCompositionEnd(e) {
    engine.state.composing = false
    const value = readValue(e.target)
    emit('update:modelValue', value)
    nextTick(() => {
        triggerSuggestions()
        emitParsed()
    })
}

function onPaste() {
    activated.value = true
    nextTick(() => {
        autoResize()
        triggerSuggestions()
        emitParsed()
    })
}

function onKeydown(e) {
    if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault()
        if (suggestions.value.length > 0) {
            const len = suggestions.value.length
            let idx = engine.state.selectedIndex
            idx = e.key === 'PageUp' ? Math.max(0, idx - 10) : Math.min(len - 1, idx + 10)
            engine.state.selectedIndex = idx
            selectedIndex.value = idx
        }
        return
    }
    if (suggestions.value.length > 0) {
        if (e.key === 'ArrowUp') {
            e.preventDefault()
            engine.navigateUp()
            selectedIndex.value = engine.state.selectedIndex
            return
        }
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            engine.navigateDown()
            selectedIndex.value = engine.state.selectedIndex
            return
        }
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            e.preventDefault()
            acceptSuggestion(selectedIndex.value)
            return
        }
    }

    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault()
        return
    }

    if (e.key === 'Escape') {
        e.preventDefault()
        activated.value = false
        return
    }

    if (e.key === 'Tab') {
        if (activated.value && suggestions.value.length > 0) {
            e.preventDefault()
            acceptSuggestion(selectedIndex.value)
        } else if (!activated.value) {
            e.preventDefault()
            activated.value = true
            triggerSuggestions()
        }
        return
    }

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        emit('submit')
        return
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const ta = textareaRef.value
        if (ta) {
            const pos = ta.selectionStart
            const len = ta.value.length
            const newPos = e.key === 'ArrowRight' ? Math.min(pos + 1, len) : Math.max(pos - 1, 0)
            engine.setQuery(ta.value)
            engine.setCursorPosition(newPos)
            engine
                .updateSuggestions()
                .then(({ ctx, seq }) => {
                    if (engine.isStale(seq)) return
                    syncFromEngine()
                    nextTick(() => {
                        updatePanelPosition(ctx)
                    })
                })
                .catch(() => {
                    syncFromEngine()
                })
        }
        return
    }
}

function acceptSuggestion(index) {
    const suggestion = engine.selectSuggestion(index)
    if (!suggestion) return

    const ta = textareaRef.value
    if (!ta) return

    const currentValue = ta.value
    // Use engine's tracked cursor — ta.selectionStart can be stale after Vue re-renders
    const cursorPos = engine.state.cursorPosition
    const ctx = engine.buildContext(currentValue.substring(0, cursorPos), currentValue)
    const range = engine.getInsertRange(ctx, currentValue, suggestion)
    const insertText = suggestion.insertText

    insertAtSelection(ta, range, insertText)
    let newCursorPos = range.start + insertText.length
    if (suggestion.cursorOffset) {
        newCursorPos = range.start + insertText.length + suggestion.cursorOffset
        ta.setSelectionRange(newCursorPos, newCursorPos)
    }
    const newValue = ta.value

    // Update engine state
    engine.setQuery(newValue)
    engine.setCursorPosition(newCursorPos)

    emit('update:modelValue', newValue)
    emitParsed()

    // Restore cursor after Vue re-render, then update suggestions
    nextTick(() => {
        const t = textareaRef.value
        if (t) {
            t.selectionStart = newCursorPos
            t.selectionEnd = newCursorPos
        }
        autoResize()
        engine
            .updateSuggestions()
            .then(({ ctx: nextCtx, seq }) => {
                if (engine.isStale(seq)) return
                flushDiagnostics()
                syncFromEngine()
                nextTick(() => {
                    updatePanelPosition(nextCtx)
                })
            })
            .catch(() => {
                flushDiagnostics()
                syncFromEngine()
            })
    })
}

function onSuggestionSelect(index) {
    acceptSuggestion(index)
    textareaRef.value?.focus()
}

function onScroll() {
    const ta = textareaRef.value
    const hl = highlightRef.value
    if (ta && hl) {
        hl.scrollTop = ta.scrollTop
        hl.scrollLeft = ta.scrollLeft
    }
}

function onFocus() {
    focused.value = true
    activated.value = true
    triggerSuggestions()
    emit('focus')
}

function onPanelMousedown(e) {
    // Allow text selection in diagnostics (mousedown.stop handles that),
    // prevent blur for everything else
    e.preventDefault()
}

function onBlur() {
    if (panelInteracting) return
    focused.value = false
    activated.value = false
    // The user has stopped typing — surface any pending diagnostics immediately.
    flushDiagnostics()
    emit('blur')
}

function autoResize() {
    const ta = textareaRef.value
    const hl = highlightRef.value
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = ta.scrollHeight + 'px'
    if (hl) {
        hl.style.height = ta.scrollHeight + 'px'
    }
}

const itemRefs = ref({})

function setItemRef(el, index) {
    if (el) {
        itemRefs.value[index] = el
    } else {
        delete itemRefs.value[index]
    }
}

function badgeText(type) {
    switch (type) {
        case 'column':
            return 'C'
        case 'transformer':
            return 'T'
        case 'renderer':
            return 'R'
        case 'delimiter':
            return 'S'
        case 'value':
            return 'V'
        default:
            return '?'
    }
}

watch(activated, (val) => {
    if (!val) {
        engine.state.setActivated(false)
        engine.clearKeyCache()
    }
})

watch(
    () => props.onKeyDiscovery,
    (newFn) => {
        engine.onKeyDiscovery = newFn || null
    },
)

watch(selectedIndex, async (idx) => {
    selectedInfo.value = engine.getSelectedInfo()
    await nextTick()
    const el = itemRefs.value[idx]
    if (el) {
        el.scrollIntoView({ block: 'nearest' })
    }
})

watch(
    () => props.modelValue,
    () => {
        nextTick(() => {
            autoResize()
            emitParsed()
        })
    },
)

watch(
    () => props.columns,
    (newColumns) => {
        engine.setColumns(newColumns)
        flushDiagnostics()
    },
)

watch(
    () => [props.parameters && [...props.parameters], props.interpolate, props.modifiers && [...props.modifiers]],
    ([parameters, interpolate, modifiers]) => {
        // A parent can give a new array with the same names at each render.
        if (!engine.setReferenceOptions({ parameters, interpolate, modifiers })) return
        // The host can change the value at the same time.
        if (engine.state.query !== props.modelValue) engine.setQuery(props.modelValue)
        // The highlight reads the engine, so a new diagnostics list redraws it.
        scheduleDiagnostics()
        if (focused.value && activated.value) engine.updateSuggestions().then(syncFromEngine)
    },
)

watch(
    () => props.registry,
    (newReg) => {
        engine.setRegistry(newReg)
        flushDiagnostics()
    },
)

watch(
    () => props.rendererRegistry,
    (newReg) => {
        engine.setRendererRegistry(newReg)
        flushDiagnostics()
    },
)

function onWindowScroll() {
    if (focused.value && activated.value && context.value) {
        updatePanelPosition(context.value)
    }
}

onMounted(() => {
    autoResize()
    window.addEventListener('scroll', onWindowScroll, true)
    if (props.autofocus) {
        nextTick(() => {
            textareaRef.value?.focus()
        })
    }
})

onBeforeUnmount(() => {
    activated.value = false
    if (diagTimer) clearTimeout(diagTimer)
    if (diagIdleTimer) clearTimeout(diagIdleTimer)
    window.removeEventListener('scroll', onWindowScroll, true)
})

function focus() {
    textareaRef.value?.focus()
}

function blur() {
    textareaRef.value?.blur()
}

function getQueryStatus() {
    engine.setQuery(props.modelValue)
    return engine.getQueryStatus()
}

function getParsedColumns() {
    engine.setQuery(props.modelValue)
    return engine.getParsedColumns()
}

defineExpose({ focus, blur, getQueryStatus, getParsedColumns, flushDiagnostics })
</script>
