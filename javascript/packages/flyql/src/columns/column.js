import { Parameter } from '../core/parameter.js'

function stepAsDict(step) {
    return {
        name: step.name,
        arguments: step.arguments.map((arg) =>
            arg instanceof Parameter ? { name: arg.name, positional: arg.positional } : arg,
        ),
    }
}

export class ParsedColumn {
    constructor(
        name,
        transformers,
        alias,
        key = null,
        displayName = '',
        {
            nameRange = null,
            transformerRanges = null,
            renderers = null,
            rendererRanges = null,
            segmentRanges = null,
        } = {},
    ) {
        this.name = name
        this.transformers = transformers
        this.alias = alias
        this.key = key
        this.displayName = displayName
        this.nameRange = nameRange
        this.transformerRanges = transformerRanges
        this.renderers = renderers || []
        this.rendererRanges = rendererRanges
        // Source range of each segment of the name, quotes included. The
        // parser sets it; it is null for a column that the host built.
        this.segmentRanges = segmentRanges
    }

    get segments() {
        return this.key ? this.key.segments : [this.name]
    }

    get isSegmented() {
        return this.key ? this.key.isSegmented : false
    }

    asDict() {
        const result = {
            name: this.name,
            transformers: this.transformers.map(stepAsDict),
            alias: this.alias,
            segments: this.segments,
            is_segmented: this.isSegmented,
            display_name: this.displayName,
        }
        if (this.renderers && this.renderers.length > 0) {
            result.renderers = this.renderers.map(stepAsDict)
        }
        return result
    }

    asJson() {
        return JSON.stringify(this.asDict())
    }
}
