export class ParserError extends Error {
    constructor(message, errno, error = null, range = null) {
        super(message)
        this.name = 'ParserError'
        this.message = message
        this.errno = errno
        this.error = error
        // Position of the error in the columns expression, in code points,
        // the same unit as the range of a query parse error.
        this.range = range
    }

    toString() {
        return this.message
    }
}
