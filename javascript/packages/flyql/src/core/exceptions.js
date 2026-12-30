export class FlyqlError extends Error {
    constructor(message) {
        super(message)
        this.name = 'FlyqlError'
    }
}

export class ParserError extends FlyqlError {
    constructor(message, errno, range = null, error = null) {
        super(message)
        this.errno = errno
        this.range = range
        this.error = error
    }

    toString() {
        return this.message
    }

    toRepresentation() {
        return this.toString()
    }
}

export class KeyParseError extends FlyqlError {
    // `errno` is the parser error code, when the error has its own code.
    constructor(message, range, errno = null) {
        super(message)
        this.range = range
        this.errno = errno
    }
}
