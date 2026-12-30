package flyql

import "fmt"

type ParseError struct {
	Code    int
	Message string
	Range   Range
	// Entry is the registry entry corresponding to Code (zero-value
	// ErrorEntry{} when Code is not present in coreParserRegistry).
	// Field is named Entry rather than Error to avoid clashing with the
	// Error() string method on this type.
	Entry ErrorEntry
}

func (e *ParseError) Error() string {
	return fmt.Sprintf("parse error at [%d,%d): %s (code %d)", e.Range.Start, e.Range.End, e.Message, e.Code)
}

type KeyParseError struct {
	Message string
	Range   Range
	// Code is the parser error code, or 0 when the error has no code of its
	// own.
	Code int
}

func (e *KeyParseError) Error() string {
	return fmt.Sprintf("key parsing error: %s", e.Message)
}
