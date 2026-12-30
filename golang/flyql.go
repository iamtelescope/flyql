package flyql

type ParseResult struct {
	Root *Node
}

func Parse(query string, opts ...Capabilities) (*ParseResult, error) {
	parser := NewParser(opts...)
	if err := parser.Parse(query); err != nil {
		return nil, err
	}
	return &ParseResult{Root: parser.Root}, nil
}
