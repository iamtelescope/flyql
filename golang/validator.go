package flyql

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"github.com/iamtelescope/flyql/golang/v3/literal"
	"github.com/iamtelescope/flyql/golang/v3/transformers"
)

// Letters and digits of any script (the same characters that the parser
// accepts in an unquoted key), plus the key punctuation.
var validColumnNameRE = regexp.MustCompile(`^[\p{L}\p{Nd}_.:/@|\-]+$`)

// iso8601DateRE matches pure YYYY-MM-DD.
var iso8601DateRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// iso8601FullRE matches the lenient iso8601 family accepted by the matcher.
var iso8601FullRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$`)

// numberLiteralRE matches the text of a decimal number: an optional sign,
// digits with an optional fraction, and an optional exponent. The same rule
// in the three languages.
var numberLiteralRE = regexp.MustCompile(`^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$`)

// isTextKind reports if the value of a literal is text: a string, or a date
// without quotes.
func isTextKind(kind literal.LiteralKind) bool {
	return kind == literal.String || kind == literal.Date
}

// isValidISO8601 performs a shape AND calendar-validity check. A value
// that matches the shape regex but represents an impossible calendar
// date (e.g. "2026-13-45") is rejected — the matcher will reject it at
// coerce time, so the validator warns now.
func isValidISO8601(s string) bool {
	if s == "" {
		return false
	}
	if iso8601DateRE.MatchString(s) {
		_, err := time.Parse("2006-01-02", s)
		return err == nil
	}
	if iso8601FullRE.MatchString(s) {
		for _, layout := range []string{
			"2006-01-02T15:04:05.999999999Z07:00",
			"2006-01-02T15:04:05Z07:00",
			"2006-01-02T15:04:05.999999999",
			"2006-01-02T15:04:05",
			"2006-01-02 15:04:05.999999999Z07:00",
			"2006-01-02 15:04:05Z07:00",
			"2006-01-02 15:04:05.999999999",
			"2006-01-02 15:04:05",
		} {
			if _, err := time.Parse(layout, s); err == nil {
				return true
			}
		}
		return false
	}
	return false
}

type rangeKey struct {
	start int
	end   int
}

// DiagnosticSeverity is the severity level of a diagnostic.
type DiagnosticSeverity string

const (
	SeverityError   DiagnosticSeverity = "error"
	SeverityWarning DiagnosticSeverity = "warning"
)

// Diagnostic is a positioned diagnostic produced by Diagnose.
//
// Range semantics per code (highlight the smallest span the user must edit):
//
//	unknown_column       -> key.SegmentRanges[0]
//	unknown_transformer  -> transformer.NameRange
//	arg_count            -> transformer.Range (full name(args...) span)
//	arg_type             -> transformer.ArgumentRanges[j]
//	chain_type           -> transformer.NameRange
//	invalid_ast          -> Range{0, 0}
type Diagnostic struct {
	Range    Range
	Message  string
	Severity DiagnosticSeverity
	Code     string
	// Entry is the registry entry corresponding to Code (zero-value
	// ErrorEntry{} when Code is not present in validatorRegistry — e.g.
	// user-supplied codes from renderer extension hooks).
	// Field is named Entry rather than Error to avoid conventional clash
	// with the Error() string method on Go error types.
	Entry ErrorEntry
}

// MakeDiag constructs a Diagnostic and populates Entry by looking up
// the validator registry. On miss, returns Diagnostic with zero-value
// Entry — no panic. Drift is caught at build-time by the parity test.
func MakeDiag(rng Range, code string, severity DiagnosticSeverity, message string) Diagnostic {
	entry := validatorRegistry[code] // zero-value if not present
	return Diagnostic{Range: rng, Code: code, Severity: severity, Message: message, Entry: entry}
}

// DiagnoseOptions changes the checks of Diagnose.
type DiagnoseOptions struct {
	// StrictDatetimeLiterals gives the diagnostic invalid_datetime_literal
	// the severity error. The default severity is warning.
	StrictDatetimeLiterals bool
	// SkipRegexCheck stops the check that gives invalid_regex. By default
	// Diagnose compiles the pattern of ~ and !~ as an RE2 regular
	// expression, the dialect of the matchers, ClickHouse and StarRocks.
	// PostgreSQL accepts syntax that RE2 does not have, such as a
	// backreference or a lookahead: set this for a host that permits such
	// patterns.
	SkipRegexCheck bool
	// Parameters has the names of the known parameters, without $. When it
	// is not nil, a parameter with a different name gives the warning
	// unknown_parameter.
	Parameters []string
	// Interpolate adds the references in quoted strings to the check of
	// Parameters.
	Interpolate bool
}

// Diagnose walks a parser-produced AST and returns positioned diagnostics
// based on the supplied column schema and transformer registry. If
// registry is nil, the default registry is used.
func Diagnose(ast *Node, schema *ColumnSchema, registry *transformers.TransformerRegistry, opts ...DiagnoseOptions) []Diagnostic {
	if ast == nil {
		return nil
	}
	if registry == nil {
		registry = transformers.DefaultRegistry()
	}
	var options DiagnoseOptions
	if len(opts) > 0 {
		options = opts[0]
	}
	diags := walk(ast, schema, registry, options)
	if options.Parameters != nil {
		diags = append(diags, diagnoseParameters(ast, options)...)
	}
	return diags
}

func diagnoseParameters(node *Node, options DiagnoseOptions) []Diagnostic {
	if node == nil {
		return nil
	}
	if node.Expression == nil {
		return append(diagnoseParameters(node.Left, options), diagnoseParameters(node.Right, options)...)
	}
	var diags []Diagnostic
	for _, ref := range ParametersWithOptions(node, ParametersOptions{Interpolate: options.Interpolate}) {
		if slices.Contains(options.Parameters, ref.Name) {
			continue
		}
		source := node.Expression.Range
		if ref.Range != nil {
			source = *ref.Range
		} else if ref.Location == "function" && node.Expression.ValueRange != nil {
			source = *node.Expression.ValueRange
		}
		diags = append(diags, MakeDiag(source, CodeUnknownParameter, SeverityWarning, "unknown parameter: $"+ref.Name))
	}
	return diags
}

func walk(node *Node, schema *ColumnSchema, registry *transformers.TransformerRegistry, options DiagnoseOptions) []Diagnostic {
	if node.Expression != nil {
		if isBoundList(node.Expression) {
			return diagnoseBoundList(node.Expression, schema, registry, options)
		}
		return diagnoseExpression(node.Expression, schema, registry, options)
	}
	var diags []Diagnostic
	if node.Left != nil {
		diags = append(diags, walk(node.Left, schema, registry, options)...)
	}
	if node.Right != nil {
		diags = append(diags, walk(node.Right, schema, registry, options)...)
	}
	return diags
}

// isBoundList reports if a parameter was the whole list: its elements have no
// ranges.
func isBoundList(expr *Expression) bool {
	return len(expr.Values) > 0 && len(expr.ValueRanges) == 0 && expr.ValueRange != nil
}

// diagnoseBoundList checks each element of a list that came from a parameter.
// The range is the parameter, so there is one diagnostic for each code.
func diagnoseBoundList(expr *Expression, schema *ColumnSchema, registry *transformers.TransformerRegistry, options DiagnoseOptions) []Diagnostic {
	source := *expr.ValueRange
	condition := *expr
	// A different range for each element, because a second problem in one range
	// has no diagnostic. These ranges are after the end of the condition.
	condition.ValueRanges = make([]Range, len(expr.Values))
	for i := range condition.ValueRanges {
		condition.ValueRanges[i] = Range{Start: source.End + 1 + i, End: source.End + 1 + i}
	}
	var diags []Diagnostic
	seen := map[string]bool{}
	for _, diag := range diagnoseExpression(&condition, schema, registry, options) {
		if diag.Range.Start > source.End {
			if seen[diag.Code] {
				continue
			}
			seen[diag.Code] = true
			diag.Range = source
		}
		diags = append(diags, diag)
	}
	return diags
}

func diagnoseExpression(expr *Expression, schema *ColumnSchema, registry *transformers.TransformerRegistry, options DiagnoseOptions) []Diagnostic {
	if expr.ValueType == literal.Constant {
		// BindParams replaced the condition: the database does not read the key.
		return nil
	}
	var diags []Diagnostic
	datetimeSeverity := SeverityWarning
	if options.StrictDatetimeLiterals {
		datetimeSeverity = SeverityError
	}

	// F15 guard: missing source ranges
	if len(expr.Key.Segments) == 0 || len(expr.Key.SegmentRanges) == 0 {
		diags = append(diags, MakeDiag(Range{Start: 0, End: 0}, CodeInvalidAST, SeverityError, "AST missing source ranges — diagnose() requires a parser-produced AST"))
		return diags
	}

	var prevOutputType Type
	var hasPrevType bool
	// mapCol is the Map column when the key is a path to a value of a map.
	var mapCol *Column

	// Nested traversal: walk all segments through schema
	col := schema.Get(expr.Key.Segments[0])
	if col == nil {
		diags = append(diags, MakeDiag(expr.Key.SegmentRanges[0], CodeUnknownColumn, SeverityError, fmt.Sprintf("column '%s' is not defined", expr.Key.Segments[0])))
		hasPrevType = false
	} else {
		// Traverse remaining segments through children
		for i := 1; i < len(expr.Key.Segments); i++ {
			if expr.Key.Segments[i] == "" {
				break // trailing dot — user still typing
			}
			if col.Children == nil {
				if flyqltype.TypePermitsUnknownChildren(col.Type) {
					if col.Type == flyqltype.Map {
						mapCol = col
					}
					col = nil
					break
				}
				diags = append(diags, MakeDiag(expr.Key.SegmentRanges[i], CodeUnknownColumn, SeverityError, fmt.Sprintf("column '%s' is not defined", expr.Key.Segments[i])))
				col = nil
				break
			}
			child := col.Children[expr.Key.Segments[i]]
			if child == nil {
				if flyqltype.TypePermitsUnknownChildren(col.Type) {
					col = nil
					break
				}
				diags = append(diags, MakeDiag(expr.Key.SegmentRanges[i], CodeUnknownColumn, SeverityError, fmt.Sprintf("column '%s' is not defined", expr.Key.Segments[i])))
				col = nil
				break
			}
			col = child
		}
		if col != nil {
			prevOutputType = col.Type
			hasPrevType = col.Type != "" && col.Type != TypeUnknown
		}
	}

	for _, tr := range expr.Key.Transformers {
		t := registry.Get(tr.Name)
		if t == nil {
			diags = append(diags, MakeDiag(tr.NameRange, CodeUnknownTransformer, SeverityError, fmt.Sprintf("unknown transformer: '%s'", tr.Name)))
			hasPrevType = false
			continue
		}

		schema := t.ArgSchema()
		requiredCount := 0
		for _, s := range schema {
			if s.Required {
				requiredCount++
			}
		}
		maxCount := len(schema)
		got := len(tr.Arguments)
		if got < requiredCount || got > maxCount {
			var expectStr string
			if requiredCount == maxCount {
				expectStr = fmt.Sprintf("%d arguments", requiredCount)
			} else {
				expectStr = fmt.Sprintf("%d..%d arguments", requiredCount, maxCount)
			}
			diags = append(diags, MakeDiag(tr.Range, CodeArgCount, SeverityError, fmt.Sprintf("%s expects %s, got %d", tr.Name, expectStr, got)))
		}

		// Per-argument type check
		for j := 0; j < len(tr.Arguments) && j < len(schema); j++ {
			expected := schema[j].Type
			actual, ok := goToFlyQLType(tr.Arguments[j])
			if !ok {
				continue
			}
			if actual == expected {
				continue
			}
			// int widens to float
			if actual == flyqltype.Int && expected == flyqltype.Float {
				continue
			}
			if j < len(tr.ArgumentRanges) {
				diags = append(diags, MakeDiag(tr.ArgumentRanges[j], CodeArgType, SeverityError, fmt.Sprintf("argument %d of %s: expected %s, got %s", j+1, tr.Name, expected, actual)))
			}
		}

		// Chain type check
		if hasPrevType && t.InputType() != flyqltype.Any && prevOutputType != t.InputType() {
			diags = append(diags, MakeDiag(tr.NameRange, CodeChainType, SeverityError, fmt.Sprintf("%s expects %s input, got %s", tr.Name, t.InputType(), prevOutputType)))
		}

		// Cascade: always use this transformer's output_type
		prevOutputType = t.OutputType()
		hasPrevType = true
	}

	// COLUMN value validation
	emittedRanges := make(map[rangeKey]struct{})
	if expr.ValueType == literal.Column {
		if v, ok := expr.Value.(string); ok && v != "" {
			if !validColumnNameRE.MatchString(v) {
				if expr.ValueRange != nil {
					diags = append(diags, MakeDiag(*expr.ValueRange, CodeInvalidColumnValue, SeverityError, fmt.Sprintf("invalid character in column name '%s'", v)))
					emittedRanges[rangeKey{expr.ValueRange.Start, expr.ValueRange.End}] = struct{}{}
				}
			} else {
				colValSegments := strings.Split(v, ".")
				resolved, parentPermissive := walkAndCheckPermissive(schema, colValSegments)
				if !resolved && !parentPermissive && expr.ValueRange != nil {
					diags = append(diags, MakeDiag(*expr.ValueRange, CodeUnknownColumnValue, SeverityError, fmt.Sprintf("column '%s' is not defined", v)))
					emittedRanges[rangeKey{expr.ValueRange.Start, expr.ValueRange.End}] = struct{}{}
				}
			}
		}
	}

	// IN-list COLUMN value validation
	for i, vt := range expr.ValuesTypes {
		if vt == literal.Column {
			if v, ok := expr.Values[i].(string); ok {
				if !validColumnNameRE.MatchString(v) {
					if i < len(expr.ValueRanges) {
						diags = append(diags, MakeDiag(expr.ValueRanges[i], CodeInvalidColumnValue, SeverityError, fmt.Sprintf("invalid character in column name '%s'", v)))
						emittedRanges[rangeKey{expr.ValueRanges[i].Start, expr.ValueRanges[i].End}] = struct{}{}
					}
				} else {
					colValSegments := strings.Split(v, ".")
					resolved, parentPermissive := walkAndCheckPermissive(schema, colValSegments)
					if !resolved && !parentPermissive && i < len(expr.ValueRanges) {
						diags = append(diags, MakeDiag(expr.ValueRanges[i], CodeUnknownColumnValue, SeverityError, fmt.Sprintf("column '%s' is not defined", v)))
						emittedRanges[rangeKey{expr.ValueRanges[i].Start, expr.ValueRanges[i].End}] = struct{}{}
					}
				}
			}
		}
	}

	// Decision 16: invalid_datetime_literal for Date/DateTime columns.
	// Precedence: suppress when another diagnostic already fired for the range.
	if col != nil && (col.Type == flyqltype.Date || col.Type == flyqltype.DateTime) {
		if expr.ValueType == literal.String {
			if v, ok := expr.Value.(string); ok && expr.ValueRange != nil {
				key := rangeKey{expr.ValueRange.Start, expr.ValueRange.End}
				if _, seen := emittedRanges[key]; !seen && !isValidISO8601(v) {
					diags = append(diags, MakeDiag(*expr.ValueRange, CodeInvalidDatetimeLiteral, datetimeSeverity, fmt.Sprintf("invalid iso8601 datetime literal '%s' for %s column '%s'", v, col.Type, col.Name)))
					emittedRanges[key] = struct{}{}
				}
			}
		}
		for i, vt := range expr.ValuesTypes {
			if vt != literal.String {
				continue
			}
			if i >= len(expr.Values) || i >= len(expr.ValueRanges) {
				continue
			}
			v, ok := expr.Values[i].(string)
			if !ok {
				continue
			}
			r := expr.ValueRanges[i]
			key := rangeKey{r.Start, r.End}
			if _, seen := emittedRanges[key]; seen {
				continue
			}
			if !isValidISO8601(v) {
				diags = append(diags, MakeDiag(r, CodeInvalidDatetimeLiteral, datetimeSeverity, fmt.Sprintf("invalid iso8601 datetime literal '%s' for %s column '%s'", v, col.Type, col.Name)))
				emittedRanges[key] = struct{}{}
			}
		}
	}

	// invalid_number_literal: a string literal that is not a number, compared
	// with a number. The database cannot convert such a value. The number is
	// an Int or Float column, the output of the transformer chain of the key,
	// or a value of a map whose values are numbers.
	// Precedence: suppress when another diagnostic already fired for the range.
	numberSubject := ""
	hasTransformers := len(expr.Key.Transformers) > 0
	switch {
	case hasTransformers:
		if hasPrevType && (prevOutputType == flyqltype.Int || prevOutputType == flyqltype.Float) {
			last := expr.Key.Transformers[len(expr.Key.Transformers)-1]
			numberSubject = fmt.Sprintf("%s result of transformer '%s'", prevOutputType, last.Name)
		}
	case col != nil && (col.Type == flyqltype.Int || col.Type == flyqltype.Float):
		numberSubject = fmt.Sprintf("%s column '%s'", col.Type, col.Name)
	case mapCol != nil && (mapCol.ValueType == flyqltype.Int || mapCol.ValueType == flyqltype.Float):
		numberSubject = fmt.Sprintf("%s values of map column '%s'", mapCol.ValueType, mapCol.Name)
	}
	if numberSubject != "" {
		check := func(value any, r Range) {
			v, ok := value.(string)
			if !ok {
				return
			}
			key := rangeKey{r.Start, r.End}
			if _, seen := emittedRanges[key]; seen || numberLiteralRE.MatchString(v) {
				return
			}
			diags = append(diags, MakeDiag(r, CodeInvalidNumberLiteral, SeverityError, fmt.Sprintf("invalid number literal '%s' for %s", v, numberSubject)))
			emittedRanges[key] = struct{}{}
		}
		switch expr.Operator {
		case OpEquals, OpNotEquals, OpGreater, OpLess, OpGreaterOrEquals, OpLessOrEquals:
			if isTextKind(expr.ValueType) && expr.ValueRange != nil {
				check(expr.Value, *expr.ValueRange)
			}
		case OpIn, OpNotIn:
			for i, vt := range expr.ValuesTypes {
				if !isTextKind(vt) || i >= len(expr.Values) || i >= len(expr.ValueRanges) {
					continue
				}
				check(expr.Values[i], expr.ValueRanges[i])
			}
		}
	}

	// number_for_text_value: a number compared with a value of a map whose
	// values are text. The database compares text with text, so the result is
	// an error or a comparison in text order. The host gives the type of the
	// values on the column. A key with a transformer is not checked.
	if mapCol != nil && mapCol.ValueType == flyqltype.String && !hasTransformers {
		keyText := strings.Join(expr.Key.Segments, ".")
		check := func(vt literal.LiteralKind, r Range) {
			if vt != literal.Integer && vt != literal.BigInt && vt != literal.Float {
				return
			}
			key := rangeKey{r.Start, r.End}
			if _, seen := emittedRanges[key]; seen {
				return
			}
			cast := "int"
			if vt == literal.Float {
				cast = "float"
			}
			diags = append(diags, MakeDiag(r, CodeNumberForTextValue, SeverityError, fmt.Sprintf("the values of '%s' are text; write %s|%s to compare as a number", mapCol.Name, keyText, cast)))
			emittedRanges[key] = struct{}{}
		}
		switch expr.Operator {
		case OpEquals, OpNotEquals, OpGreater, OpLess, OpGreaterOrEquals, OpLessOrEquals:
			if expr.ValueRange != nil {
				check(expr.ValueType, *expr.ValueRange)
			}
		case OpIn, OpNotIn:
			for i, vt := range expr.ValuesTypes {
				if i < len(expr.ValueRanges) {
					check(vt, expr.ValueRanges[i])
				}
			}
		}
	}

	// invalid_regex: the string literal of ~ or !~ does not compile as an RE2
	// regular expression. The matcher and the database cannot compile it.
	if !options.SkipRegexCheck && (expr.Operator == OpRegex || expr.Operator == OpNotRegex) && expr.ValueType == literal.String && expr.ValueRange != nil {
		if v, ok := expr.Value.(string); ok {
			key := rangeKey{expr.ValueRange.Start, expr.ValueRange.End}
			if _, seen := emittedRanges[key]; !seen {
				if _, err := regexp.Compile(v); err != nil {
					diags = append(diags, MakeDiag(*expr.ValueRange, CodeInvalidRegex, SeverityError, fmt.Sprintf("invalid regular expression '%s': %v", v, err)))
					emittedRanges[key] = struct{}{}
				}
			}
		}
	}

	// Values allowlist: applies to =/!= equality values and in/not-in list
	// elements, mirroring the generators. A nested column has its own list; a
	// path inside a column has none. Null literals, patterns (like/regex) and column references are not domain
	// values and are never checked. Precedence: suppress when another
	// diagnostic already fired for the range.
	// A path that is not complete, `user.`, has an empty segment.
	if col != nil && len(col.Values) > 0 && !slices.Contains(expr.Key.Segments, "") {
		allowed := func(s string) bool {
			for _, v := range col.Values {
				if v == s {
					return true
				}
			}
			return false
		}
		if (expr.Operator == OpEquals || expr.Operator == OpNotEquals) &&
			expr.ValueType != literal.Null && expr.ValueType != literal.Column &&
			expr.ValueType != literal.Function && expr.ValueType != literal.Parameter && expr.ValueRange != nil {
			valueStr := fmt.Sprintf("%v", expr.Value)
			key := rangeKey{expr.ValueRange.Start, expr.ValueRange.End}
			if _, seen := emittedRanges[key]; !seen && !allowed(valueStr) {
				diags = append(diags, MakeDiag(*expr.ValueRange, CodeValueNotAllowed, SeverityError, fmt.Sprintf("unknown value: %s", valueStr)))
				emittedRanges[key] = struct{}{}
			}
		}
		if expr.Operator == OpIn || expr.Operator == OpNotIn {
			for i, v := range expr.Values {
				if i < len(expr.ValuesTypes) && (expr.ValuesTypes[i] == literal.Null || expr.ValuesTypes[i] == literal.Column || expr.ValuesTypes[i] == literal.Parameter) {
					continue
				}
				if i >= len(expr.ValueRanges) {
					continue
				}
				valueStr := fmt.Sprintf("%v", v)
				if allowed(valueStr) {
					continue
				}
				r := expr.ValueRanges[i]
				key := rangeKey{r.Start, r.End}
				if _, seen := emittedRanges[key]; seen {
					continue
				}
				diags = append(diags, MakeDiag(r, CodeValueNotAllowed, SeverityError, fmt.Sprintf("unknown value: %s", valueStr)))
				emittedRanges[key] = struct{}{}
			}
		}
	}

	return diags
}

// walkAndCheckPermissive walks a dotted path against the schema and
// reports (resolved, parentPermissive). On failure mid-walk,
// parentPermissive is true iff the deepest resolved parent is a
// JSON-family type — callers use this to suppress unknown-column-value
// diagnostics for paths under semantically dynamic parents.
func walkAndCheckPermissive(schema *ColumnSchema, segments []string) (bool, bool) {
	if len(segments) == 0 {
		return false, false
	}
	col := schema.Get(segments[0])
	if col == nil {
		return false, false
	}
	for i := 1; i < len(segments); i++ {
		if col.Children == nil {
			return false, flyqltype.TypePermitsUnknownChildren(col.Type)
		}
		child := col.Children[segments[i]]
		if child == nil {
			return false, flyqltype.TypePermitsUnknownChildren(col.Type)
		}
		col = child
	}
	return true, false
}

// goToFlyQLType maps a Go runtime value to its flyql.Type.
func goToFlyQLType(v any) (flyqltype.Type, bool) {
	switch v.(type) {
	case bool:
		return flyqltype.Bool, true
	case int, int64, int32:
		return flyqltype.Int, true
	case float64, float32:
		return flyqltype.Float, true
	case string:
		return flyqltype.String, true
	default:
		return "", false
	}
}
