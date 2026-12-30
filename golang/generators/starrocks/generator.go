package starrocks

import (
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"github.com/iamtelescope/flyql/golang/v3/generators/common"
	"github.com/iamtelescope/flyql/golang/v3/internal/values"
	"github.com/iamtelescope/flyql/golang/v3/literal"
	"github.com/iamtelescope/flyql/golang/v3/transformers"
)

func getIdentifier(column *Column) string {
	if column.RawIdentifier != "" {
		return column.RawIdentifier
	}
	escaped := strings.ReplaceAll(column.Name, "`", "``")
	return fmt.Sprintf("`%s`", escaped)
}

func quoteAlias(alias string) string {
	escaped := strings.ReplaceAll(alias, "`", "``")
	return "`" + escaped + "`"
}

// quoteIdentifier quotes one StarRocks identifier. Embedded backticks are
// doubled, so the name cannot close the quoted identifier.
func quoteIdentifier(name string) string {
	return "`" + strings.ReplaceAll(name, "`", "``") + "`"
}

// quoteStructPath quotes each STRUCT field of a key path and joins them with
// dots. The path segments come from the query text (a quoted segment can hold
// any character), so each segment must be quoted separately.
func quoteStructPath(path []string) string {
	quoted := make([]string, len(path))
	for i, part := range path {
		quoted[i] = quoteIdentifier(part)
	}
	return strings.Join(quoted, ".")
}

func applyTransformerSQL(columnRef string, keyTransformers []flyql.Transformer, dialect string, registry *transformers.TransformerRegistry) (string, error) {
	return common.ApplyTransformerSQL(columnRef, keyTransformers, dialect, registry)
}

func validateTransformerChain(keyTransformers []flyql.Transformer, registry *transformers.TransformerRegistry) error {
	currentType := flyqltype.String
	for i, t := range keyTransformers {
		transformer := registry.Get(t.Name)
		if transformer == nil {
			return fmt.Errorf("unknown transformer: %s", t.Name)
		}
		if transformer.InputType() != flyqltype.Any && transformer.InputType() != currentType {
			return fmt.Errorf("transformer chain type error: '%s' at position %d requires %s input, but received %s",
				t.Name, i, transformer.InputType(), currentType)
		}
		currentType = transformer.OutputType()
	}
	return nil
}

var validOperators = map[string]bool{
	flyql.OpEquals:          true,
	flyql.OpNotEquals:       true,
	flyql.OpRegex:           true,
	flyql.OpNotRegex:        true,
	flyql.OpGreater:         true,
	flyql.OpLess:            true,
	flyql.OpGreaterOrEquals: true,
	flyql.OpLessOrEquals:    true,
	flyql.OpIn:              true,
	flyql.OpNotIn:           true,
	flyql.OpHas:             true,
	flyql.OpNotHas:          true,
	flyql.OpLike:            true,
	flyql.OpNotLike:         true,
	flyql.OpILike:           true,
	flyql.OpNotILike:        true,
}

var validBoolOperators = map[string]bool{
	flyql.BoolOpAnd: true,
	flyql.BoolOpOr:  true,
}

var boolOpToSQL = map[string]string{
	flyql.BoolOpAnd: "AND",
	flyql.BoolOpOr:  "OR",
}

var operatorToStarRocksOperator = map[string]string{
	flyql.OpEquals:          "=",
	flyql.OpNotEquals:       "!=",
	flyql.OpRegex:           "regexp",
	flyql.OpNotRegex:        "regexp",
	flyql.OpGreater:         ">",
	flyql.OpLess:            "<",
	flyql.OpGreaterOrEquals: ">=",
	flyql.OpLessOrEquals:    "<=",
}

var jsonKeyPattern = regexp.MustCompile(`^[a-zA-Z_][.a-zA-Z0-9_-]*$`)

// BEL, VT and FF have no entry: an escape that StarRocks does not know would
// lose its backslash. These characters go into the literal as is.
var escapeCharsMap = map[rune]string{
	'\b':   "\\b",
	'\r':   "\\r",
	'\n':   "\\n",
	'\t':   "\\t",
	'\x00': "\\0",
	'\\':   "\\\\",
	'\'':   "\\'",
}

type GeneratorOptions struct {
	DefaultTimezone string
	Format          bool
	IndentChar      string
	IndentCount     int
}

func NewGeneratorOptions() *GeneratorOptions {
	return &GeneratorOptions{DefaultTimezone: "UTC", IndentChar: " ", IndentCount: 2}
}

func (o *GeneratorOptions) indentUnit() string {
	if o.IndentChar == "" || o.IndentCount <= 0 {
		return ""
	}
	return strings.Repeat(o.IndentChar, o.IndentCount)
}

func escapeStringValue(s string) string {
	var sb strings.Builder
	sb.WriteRune('\'')
	for _, c := range s {
		if escaped, ok := escapeCharsMap[c]; ok {
			sb.WriteString(escaped)
		} else {
			sb.WriteRune(c)
		}
	}
	sb.WriteRune('\'')
	return sb.String()
}

var durationUnitToStarRocks = map[string]string{
	"s": "SECOND",
	"m": "MINUTE",
	"h": "HOUR",
	"d": "DAY",
}

func functionCallToStarRocksSQL(fc *flyql.FunctionCall, defaultTz string) (string, error) {
	resolveTz := func(explicit string) string {
		if explicit != "" {
			return explicit
		}
		if defaultTz != "" {
			return defaultTz
		}
		return "UTC"
	}

	switch fc.Name {
	case "ago":
		var parts []string
		if err := flyql.ValidateDurations(fc.DurationArgs); err != nil {
			return "", err
		}
		for _, d := range fc.DurationArgs {
			val := d.Value
			unit := d.Unit
			if unit == "w" {
				val = val * 7
				unit = "d"
			}
			srUnit, ok := durationUnitToStarRocks[unit]
			if !ok {
				return "", fmt.Errorf("unsupported duration unit: %s", unit)
			}
			parts = append(parts, fmt.Sprintf("INTERVAL %d %s", val, srUnit))
		}
		return "(NOW() - " + strings.Join(parts, " - ") + ")", nil

	case "now":
		return "NOW()", nil

	case "today":
		tz := resolveTz(fc.Timezone)
		return fmt.Sprintf("DATE(CONVERT_TZ(NOW(), 'UTC', %s))", escapeStringValue(tz)), nil

	case "startOf":
		tz := resolveTz(fc.Timezone)
		escapedTz := escapeStringValue(tz)
		switch fc.Unit {
		case "day":
			return fmt.Sprintf("DATE_FORMAT(CONVERT_TZ(NOW(), 'UTC', %s), '%%Y-%%m-%%d 00:00:00')", escapedTz), nil
		case "week":
			return fmt.Sprintf("DATE_TRUNC('WEEK', CONVERT_TZ(NOW(), 'UTC', %s))", escapedTz), nil
		case "month":
			return fmt.Sprintf("DATE_TRUNC('MONTH', CONVERT_TZ(NOW(), 'UTC', %s))", escapedTz), nil
		default:
			return "", fmt.Errorf("unsupported startOf unit: %s", fc.Unit)
		}

	default:
		return "", fmt.Errorf("unsupported function: %s", fc.Name)
	}
}

func validateOperator(op string) error {
	if !validOperators[op] {
		return fmt.Errorf("invalid operator: %s", op)
	}
	return nil
}

func validateBoolOperator(op string) error {
	if !validBoolOperators[op] {
		return fmt.Errorf("invalid bool operator: %s", op)
	}
	return nil
}

func validateJSONPathPart(part string) error {
	if part == "" {
		return fmt.Errorf("invalid JSON path part")
	}
	if !jsonKeyPattern.MatchString(part) {
		return fmt.Errorf("invalid JSON path part")
	}
	return nil
}

func escapeLikeParam(value string) string {
	runes := []rune(value)
	var likeEscaped strings.Builder
	for i := 0; i < len(runes); i++ {
		c := runes[i]
		if c == '\\' {
			if i+1 < len(runes) && (runes[i+1] == '%' || runes[i+1] == '_') {
				likeEscaped.WriteRune(c)
				likeEscaped.WriteRune(runes[i+1])
				i++
			} else {
				likeEscaped.WriteString("\\\\")
			}
		} else {
			likeEscaped.WriteRune(c)
		}
	}
	result, _ := EscapeParam(likeEscaped.String())
	return result
}

func EscapeParam(item any) (string, error) {
	if item == nil {
		return "NULL", nil
	}

	switch v := item.(type) {
	case string:
		var sb strings.Builder
		sb.WriteRune('\'')
		for _, c := range v {
			if escaped, ok := escapeCharsMap[c]; ok {
				sb.WriteString(escaped)
			} else {
				sb.WriteRune(c)
			}
		}
		sb.WriteRune('\'')
		return sb.String(), nil
	case bool:
		if v {
			return "true", nil
		}
		return "false", nil
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
		return fmt.Sprintf("%d", v), nil
	case *big.Int:
		if v == nil {
			return "NULL", nil
		}
		return v.String(), nil
	case float32:
		if math.IsInf(float64(v), 0) || math.IsNaN(float64(v)) {
			return "", fmt.Errorf("unsupported numeric value for EscapeParam: %v", v)
		}
		return strconv.FormatFloat(float64(v), 'f', -1, 32), nil
	case float64:
		if math.IsInf(v, 0) || math.IsNaN(v) {
			return "", fmt.Errorf("unsupported numeric value for EscapeParam: %v", v)
		}
		return strconv.FormatFloat(v, 'f', -1, 64), nil
	default:
		return "", fmt.Errorf("unsupported type for EscapeParam: %T", v)
	}
}

// quoteJSONPathParts quotes each part of a JSON path. A part with a double
// quote is an error: the quoted form of a StarRocks JSON path has no escape
// for it, so the quote would end the key and change the path.
func quoteJSONPathParts(parts []string) ([]string, error) {
	quoted := make([]string, len(parts))
	for i, part := range parts {
		if strings.ContainsRune(part, '"') {
			return nil, fmt.Errorf("invalid JSON path part")
		}
		quoted[i] = QuoteJSONPathPart(part)
	}
	return quoted, nil
}

// QuoteJSONPathPart quotes one part of a JSON path. It does not check the
// part: a part with a double quote changes the path.
func QuoteJSONPathPart(part string) string {
	var sb strings.Builder
	sb.WriteString("'\"")
	for _, c := range part {
		if escaped, ok := escapeCharsMap[c]; ok {
			sb.WriteString(escaped)
		} else {
			sb.WriteRune(c)
		}
	}
	sb.WriteString("\"'")
	return sb.String()
}

func IsNumber(value any) bool {
	switch v := value.(type) {
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64:
		return true
	case string:
		if _, err := strconv.ParseFloat(v, 64); err == nil {
			return true
		}
		if _, err := strconv.ParseInt(v, 10, 64); err == nil {
			return true
		}
		return false
	default:
		return false
	}
}

// checkValueColumns returns an error for a column on the value side that
// `columns` does not have. Without this check the name becomes a string in the
// SQL.
func checkValueColumns(expr *flyql.Expression, columns map[string]*Column) error {
	return values.EachColumn(expr, func(key flyql.Key) error {
		column, path, err := resolveColumn(key, columns)
		if err == nil {
			_, err = buildSelectExpr(column, path)
		}
		return err
	})
}

func resolveRhsColumnRef(value string, columns map[string]*Column) (string, bool) {
	key, err := flyql.ParseKey(value, 0)
	if err != nil {
		return "", false
	}
	column, path, err := resolveColumn(key, columns)
	if err != nil {
		return "", false
	}
	ref, err := buildSelectExpr(column, path)
	if err != nil {
		return "", false
	}
	return ref, true
}

func expressionToSQLSimpleWithOptions(expr *flyql.Expression, columns map[string]*Column, registry *transformers.TransformerRegistry, options *GeneratorOptions) (string, error) {
	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	if expr.ValueType == literal.Function {
		fc, ok := expr.Value.(*flyql.FunctionCall)
		if !ok {
			return "", fmt.Errorf("expected FunctionCall value for function type")
		}
		if column.FlyQLType() != "" && column.FlyQLType() != flyqltype.Date {
			return "", fmt.Errorf("temporal function '%s' is not valid for column '%s' of type '%s'", fc.Name, columnName, column.FlyQLType())
		}
		defaultTz := "UTC"
		if options != nil && options.DefaultTimezone != "" {
			defaultTz = options.DefaultTimezone
		}
		value, err := functionCallToStarRocksSQL(fc, defaultTz)
		if err != nil {
			return "", err
		}
		colRef := getIdentifier(column)
		if len(expr.Key.Transformers) > 0 {
			if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
				return "", err
			}
			colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		return fmt.Sprintf("%s %s %s", colRef, expr.Operator, value), nil
	}

	// Check for COLUMN value type (RHS column reference)
	if expr.ValueType == literal.Column {
		rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns)
		if resolved {
			colRef := getIdentifier(column)
			if len(expr.Key.Transformers) > 0 {
				if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
					return "", err
				}
				var err error
				colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			switch expr.Operator {
			case flyql.OpRegex:
				return fmt.Sprintf("regexp(%s, %s)", colRef, rhsRef), nil
			case flyql.OpNotRegex:
				return fmt.Sprintf("NOT regexp(%s, %s)", colRef, rhsRef), nil
			default:
				return fmt.Sprintf("%s %s %s", colRef, expr.Operator, rhsRef), nil
			}
		}
	}

	// The Values allowlist constrains equality values only: patterns
	// (like/regex) and null presence predicates are not domain values.
	if (expr.Operator == flyql.OpEquals || expr.Operator == flyql.OpNotEquals) && expr.ValueType != literal.Null && len(column.Values) > 0 {
		valueStr := fmt.Sprintf("%v", expr.Value)
		found := false
		for _, v := range column.Values {
			if v == valueStr {
				found = true
				break
			}
		}
		if !found {
			return "", fmt.Errorf("unknown value: %v", expr.Value)
		}
	}

	if column.FlyQLType() != "" && len(expr.Key.Transformers) == 0 {
		if err := ValidateOperation(expr.Value, column.FlyQLType(), expr.Operator); err != nil {
			return "", err
		}
	}

	colRef := getIdentifier(column)
	if len(expr.Key.Transformers) > 0 {
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		var err error
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
	}

	switch expr.Operator {
	case flyql.OpRegex:
		value, err := EscapeParam(fmt.Sprintf("%v", expr.Value))
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("regexp(%s, %s)", colRef, value), nil

	case flyql.OpNotRegex:
		value, err := EscapeParam(fmt.Sprintf("%v", expr.Value))
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("NOT regexp(%s, %s)", colRef, value), nil

	case flyql.OpEquals, flyql.OpNotEquals:
		if expr.ValueType == literal.Null {
			if expr.Operator == flyql.OpEquals {
				return fmt.Sprintf("%s IS NULL", colRef), nil
			}
			return fmt.Sprintf("%s IS NOT NULL", colRef), nil
		}
		if expr.ValueType == literal.Boolean {
			boolLiteral := "false"
			if v, ok := expr.Value.(bool); ok && v {
				boolLiteral = "true"
			}
			return fmt.Sprintf("%s %s %s", colRef, expr.Operator, boolLiteral), nil
		}
		escapedValue, err := EscapeParam(expr.Value)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("%s %s %s", colRef, expr.Operator, escapedValue), nil

	default:
		value, err := EscapeParam(expr.Value)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("%s %s %s", colRef, expr.Operator, value), nil
	}
}

func isNullComparison(expr *flyql.Expression) bool {
	return expr.ValueType == literal.Null && (expr.Operator == flyql.OpEquals || expr.Operator == flyql.OpNotEquals)
}

// nullTestSQL returns the null test for a map, array or struct value.
// StarRocks gives NULL for a missing key and for an index after the end.
func nullTestSQL(expr *flyql.Expression, leafExpr string) string {
	if expr.Operator == flyql.OpEquals {
		return fmt.Sprintf("%s IS NULL", leafExpr)
	}
	return fmt.Sprintf("%s IS NOT NULL", leafExpr)
}

// jsonNullComparisonSQL returns the null test for a JSON path of a key that
// can have transformers. A chain that starts with a transformer that accepts
// any input (a cast) gives null for a missing path, for a JSON null and for a
// value that does not fit, so the test is on the result of the chain. Other
// transformers are only validated.
func jsonNullComparisonSQL(expr *flyql.Expression, columnExp string) (string, error) {
	registry := transformers.DefaultRegistry()
	if common.TransformerInputType(expr.Key.Transformers, registry) == flyqltype.Any {
		leafExpr, err := applyTransformerSQL(fmt.Sprintf("cast(%s as string)", columnExp), expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
		return nullTestSQL(expr, leafExpr), nil
	}
	if _, err := applyTransformerSQL(columnExp, expr.Key.Transformers, "starrocks", registry); err != nil {
		return "", err
	}
	return jsonNullTestSQL(expr, columnExp), nil
}

// jsonNullTestSQL returns the null test for a JSON path. A missing path is an
// SQL NULL, but a JSON null is a JSON value, so the test compares with the two.
func jsonNullTestSQL(expr *flyql.Expression, leafExpr string) string {
	if expr.Operator == flyql.OpEquals {
		return fmt.Sprintf("(%s IS NULL OR %s = parse_json('null'))", leafExpr, leafExpr)
	}
	return fmt.Sprintf("(%s IS NOT NULL AND %s != parse_json('null'))", leafExpr, leafExpr)
}

func expressionToSQLSegmented(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	if expr.ValueType == literal.Function {
		return "", fmt.Errorf("temporal functions are not supported with segmented keys")
	}
	reverseOperator := ""
	if expr.Operator == flyql.OpNotRegex {
		reverseOperator = "NOT "
	}
	operator := operatorToStarRocksOperator[expr.Operator]

	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	if column.FlyQLType() != "" && len(expr.Key.Transformers) == 0 {
		if err := ValidateOperation(expr.Value, column.FlyQLType(), expr.Operator); err != nil {
			return "", err
		}
	}

	isRegexOp := expr.Operator == flyql.OpRegex || expr.Operator == flyql.OpNotRegex
	hasTransformers := len(expr.Key.Transformers) > 0

	if column.FlyQLType() == flyqltype.JSON {
		jsonPath := expr.Key.Segments[1:]
		for _, part := range jsonPath {
			if err := validateJSONPathPart(part); err != nil {
				return "", err
			}
		}
		pathParts, err := quoteJSONPathParts(jsonPath)
		if err != nil {
			return "", err
		}
		jsonPathStr := strings.Join(pathParts, "->")

		var value string
		if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); expr.ValueType == literal.Column && resolved {
			value = rhsRef
		} else {
			var err error
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}

		columnExp := fmt.Sprintf("%s->%s", getIdentifier(column), jsonPathStr)
		if isNullComparison(expr) {
			return jsonNullComparisonSQL(expr, columnExp)
		}
		if isRegexOp || hasTransformers {
			columnExp = fmt.Sprintf("cast(%s as string)", columnExp)
		}
		if hasTransformers {
			registry := transformers.DefaultRegistry()
			var err error
			columnExp, err = applyTransformerSQL(columnExp, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			return nullTestSQL(expr, columnExp), nil
		}
		return fmt.Sprintf("%s %s%s %s", columnExp, reverseOperator, operator, value), nil

	} else if column.FlyQLType() == flyqltype.Map {
		mapPath := expr.Key.Segments[1:]
		escapedParts := make([]string, len(mapPath))
		for i, part := range mapPath {
			escaped, err := EscapeParam(part)
			if err != nil {
				return "", err
			}
			escapedParts[i] = escaped
		}
		mapKey := strings.Join(escapedParts, "][")

		var value string
		if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); expr.ValueType == literal.Column && resolved {
			value = rhsRef
		} else {
			var err error
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
		columnExp := fmt.Sprintf("%s[%s]", getIdentifier(column), mapKey)
		if hasTransformers {
			registry := transformers.DefaultRegistry()
			var err error
			columnExp, err = applyTransformerSQL(columnExp, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			return nullTestSQL(expr, columnExp), nil
		}
		return fmt.Sprintf("%s %s%s %s", columnExp, reverseOperator, operator, value), nil

	} else if column.FlyQLType() == flyqltype.Array {
		arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
		arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
		if err != nil {
			return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
		}
		sqlIndex := arrayIndex + 1

		var value string
		if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); expr.ValueType == literal.Column && resolved {
			value = rhsRef
		} else {
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
		columnExp := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
		if hasTransformers {
			registry := transformers.DefaultRegistry()
			columnExp, err = applyTransformerSQL(columnExp, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			return nullTestSQL(expr, columnExp), nil
		}
		return fmt.Sprintf("%s %s%s %s", columnExp, reverseOperator, operator, value), nil

	} else if column.FlyQLType() == flyqltype.Struct {
		structPath := expr.Key.Segments[1:]
		structColumn := quoteStructPath(structPath)

		var value string
		if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); expr.ValueType == literal.Column && resolved {
			value = rhsRef
		} else {
			var err error
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
		columnExp := fmt.Sprintf("%s.%s", getIdentifier(column), structColumn)
		if hasTransformers {
			registry := transformers.DefaultRegistry()
			var err error
			columnExp, err = applyTransformerSQL(columnExp, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			return nullTestSQL(expr, columnExp), nil
		}
		return fmt.Sprintf("%s %s%s %s", columnExp, reverseOperator, operator, value), nil

	} else if column.FlyQLType() == flyqltype.JSONString {
		jsonPath := expr.Key.Segments[1:]
		for _, part := range jsonPath {
			if err := validateJSONPathPart(part); err != nil {
				return "", err
			}
		}
		pathParts, err := quoteJSONPathParts(jsonPath)
		if err != nil {
			return "", err
		}
		jsonPathStr := strings.Join(pathParts, "->")

		var value string
		if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); expr.ValueType == literal.Column && resolved {
			value = rhsRef
		} else {
			var err error
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}

		columnExp := fmt.Sprintf("parse_json(%s)->%s", getIdentifier(column), jsonPathStr)
		if isNullComparison(expr) {
			return jsonNullComparisonSQL(expr, columnExp)
		}
		if isRegexOp || hasTransformers {
			columnExp = fmt.Sprintf("cast(%s as string)", columnExp)
		}
		if hasTransformers {
			registry := transformers.DefaultRegistry()
			var err error
			columnExp, err = applyTransformerSQL(columnExp, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			return nullTestSQL(expr, columnExp), nil
		}
		return fmt.Sprintf("%s %s%s %s", columnExp, reverseOperator, operator, value), nil

	} else {
		return "", fmt.Errorf("path search for unsupported column type")
	}
}

// validateInListAgainstAllowedValues checks in/not-in list elements against the
// column's Values allowlist. Null elements and resolvable column references are
// not domain values and are skipped.
func validateInListAgainstAllowedValues(expr *flyql.Expression, allowed []string, columns map[string]*Column) error {
	for i, v := range expr.Values {
		if i < len(expr.ValuesTypes) {
			if expr.ValuesTypes[i] == literal.Null {
				continue
			}
			if expr.ValuesTypes[i] == literal.Column {
				if _, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", v), columns); resolved {
					continue
				}
			}
		}
		valueStr := fmt.Sprintf("%v", v)
		found := false
		for _, av := range allowed {
			if av == valueStr {
				found = true
				break
			}
		}
		if !found {
			return fmt.Errorf("unknown value: %v", v)
		}
	}
	return nil
}

func inExpressionToSQL(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	isNotIn := expr.Operator == flyql.OpNotIn

	if len(expr.Values) == 0 {
		if isNotIn {
			return "1", nil
		}
		return "0", nil
	}

	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	if len(column.Values) > 0 && !expr.Key.IsSegmented() {
		if err := validateInListAgainstAllowedValues(expr, column.Values, columns); err != nil {
			return "", err
		}
	}

	isHeterogeneous := len(expr.ValuesTypes) > 0 && func() bool {
		// A date has the same result as its text in quotes.
		kind := func(vt literal.LiteralKind) literal.LiteralKind {
			if vt == literal.Date {
				return literal.String
			}
			return vt
		}
		first := kind(expr.ValuesTypes[0])
		for _, vt := range expr.ValuesTypes[1:] {
			if kind(vt) != first {
				return true
			}
		}
		return false
	}()
	onlyColumns := !isHeterogeneous && len(expr.ValuesTypes) > 0 && expr.ValuesTypes[0] == literal.Column
	if column.FlyQLType() != "" && !expr.Key.IsSegmented() && !isHeterogeneous && !onlyColumns && len(expr.Key.Transformers) == 0 {
		if err := ValidateInListTypes(expr.Values, column.FlyQLType()); err != nil {
			return "", err
		}
	}

	valueParts := make([]string, len(expr.Values))
	for i, v := range expr.Values {
		if len(expr.ValuesTypes) > i && expr.ValuesTypes[i] == literal.Column {
			if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", v), columns); resolved {
				valueParts[i] = rhsRef
				continue
			}
		}
		escaped, err := EscapeParam(v)
		if err != nil {
			return "", err
		}
		valueParts[i] = escaped
	}
	valuesSQL := strings.Join(valueParts, ", ")

	sqlOp := "IN"
	if isNotIn {
		sqlOp = "NOT IN"
	}

	hasTransformers := len(expr.Key.Transformers) > 0

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("%s->%s", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(fmt.Sprintf("cast(%s as string)", leafExpr), expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapPath := expr.Key.Segments[1:]
			escapedParts := make([]string, len(mapPath))
			for i, part := range mapPath {
				escaped, err := EscapeParam(part)
				if err != nil {
					return "", err
				}
				escapedParts[i] = escaped
			}
			mapKey := strings.Join(escapedParts, "][")
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), mapKey)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL), nil
		} else if column.FlyQLType() == flyqltype.Struct {
			structPath := expr.Key.Segments[1:]
			structColumn := quoteStructPath(structPath)
			leafExpr := fmt.Sprintf("%s.%s", getIdentifier(column), structColumn)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL), nil
		} else if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("parse_json(%s)->%s", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(fmt.Sprintf("cast(%s as string)", leafExpr), expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	colRef := getIdentifier(column)
	if hasTransformers {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		var err error
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
	}
	return fmt.Sprintf("%s %s (%s)", colRef, sqlOp, valuesSQL), nil
}

func hasExpressionToSQL(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	isNotHas := expr.Operator == flyql.OpNotHas

	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	var value string
	if rhsRef, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); expr.ValueType == literal.Column && resolved {
		value = rhsRef
	} else {
		var err error
		value, err = EscapeParam(expr.Value)
		if err != nil {
			return "", err
		}
	}

	hasTransformers := len(expr.Key.Transformers) > 0

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("cast(%s->%s as string)", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("INSTR(%s, %s) = 0", leafExpr, value), nil
			}
			return fmt.Sprintf("INSTR(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapPath := expr.Key.Segments[1:]
			escapedParts := make([]string, len(mapPath))
			for i, part := range mapPath {
				escaped, err := EscapeParam(part)
				if err != nil {
					return "", err
				}
				escapedParts[i] = escaped
			}
			mapKey := strings.Join(escapedParts, "][")
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), mapKey)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("INSTR(%s, %s) = 0", leafExpr, value), nil
			}
			return fmt.Sprintf("INSTR(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("INSTR(%s, %s) = 0", leafExpr, value), nil
			}
			return fmt.Sprintf("INSTR(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.Struct {
			structPath := expr.Key.Segments[1:]
			structColumn := quoteStructPath(structPath)
			leafExpr := fmt.Sprintf("%s.%s", getIdentifier(column), structColumn)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("INSTR(%s, %s) = 0", leafExpr, value), nil
			}
			return fmt.Sprintf("INSTR(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("cast(parse_json(%s)->%s as string)", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("INSTR(%s, %s) = 0", leafExpr, value), nil
			}
			return fmt.Sprintf("INSTR(%s, %s) > 0", leafExpr, value), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	colRef := getIdentifier(column)
	if hasTransformers {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		var err error
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
	}

	isArrayResult := (column.FlyQLType() == flyqltype.Array)
	if len(expr.Key.Transformers) > 0 {
		registry := transformers.DefaultRegistry()
		lastT := registry.Get(expr.Key.Transformers[len(expr.Key.Transformers)-1].Name)
		if lastT != nil && lastT.OutputType() == flyqltype.Array {
			isArrayResult = true
		}
	}

	if isArrayResult {
		if isNotHas {
			return fmt.Sprintf("NOT array_contains(%s, %s)", colRef, value), nil
		}
		return fmt.Sprintf("array_contains(%s, %s)", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.String {
		if isNotHas {
			return fmt.Sprintf("(%s IS NULL OR INSTR(%s, %s) = 0)", colRef, colRef, value), nil
		}
		return fmt.Sprintf("INSTR(%s, %s) > 0", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.Map {
		if isNotHas {
			return fmt.Sprintf("NOT array_contains(map_keys(%s), %s)", colRef, value), nil
		}
		return fmt.Sprintf("array_contains(map_keys(%s), %s)", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.JSON {
		if isNotHas {
			return fmt.Sprintf("NOT json_exists(%s, concat('$.', %s))", colRef, value), nil
		}
		return fmt.Sprintf("json_exists(%s, concat('$.', %s))", colRef, value), nil
	} else {
		return "", fmt.Errorf("has operator is not supported for column type: %s", column.FlyQLType())
	}
}

// StarRocks has no ILIKE operator. The case-insensitive operators compare the
// lower-case form of the two sides with LIKE.
func formatLikeSQL(leafExpr, operator, value string) string {
	switch operator {
	case flyql.OpILike:
		return fmt.Sprintf("lower(%s) LIKE lower(%s)", leafExpr, value)
	case flyql.OpNotILike:
		return fmt.Sprintf("lower(%s) NOT LIKE lower(%s)", leafExpr, value)
	case flyql.OpNotLike:
		return fmt.Sprintf("%s NOT LIKE %s", leafExpr, value)
	default:
		return fmt.Sprintf("%s LIKE %s", leafExpr, value)
	}
}

func likeExpressionToSQL(expr *flyql.Expression, columns map[string]*Column, registry *transformers.TransformerRegistry) (string, error) {
	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	var rhsRef string
	rhsResolved := false
	if expr.ValueType == literal.Column {
		if ref, resolved := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); resolved {
			rhsRef = ref
			rhsResolved = true
		}
	}
	var value string
	if rhsResolved {
		value = rhsRef
	} else {
		value = escapeLikeParam(fmt.Sprintf("%v", expr.Value))
	}

	colID := getIdentifier(column)
	hasTransformers := len(expr.Key.Transformers) > 0

	if expr.Key.IsSegmented() {
		switch column.FlyQLType() {
		case flyqltype.JSON:
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("cast(%s->%s as string)", colID, jsonPathStr)
			if hasTransformers {
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return formatLikeSQL(leafExpr, expr.Operator, value), nil
		case flyqltype.JSONString:
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("cast(parse_json(%s)->%s as string)", colID, jsonPathStr)
			if hasTransformers {
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return formatLikeSQL(leafExpr, expr.Operator, value), nil
		case flyqltype.Map:
			mapPath := expr.Key.Segments[1:]
			escapedParts := make([]string, len(mapPath))
			for i, part := range mapPath {
				escaped, err := EscapeParam(part)
				if err != nil {
					return "", err
				}
				escapedParts[i] = escaped
			}
			mapKey := strings.Join(escapedParts, "][")
			leafExpr := fmt.Sprintf("%s[%s]", colID, mapKey)
			if hasTransformers {
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return formatLikeSQL(leafExpr, expr.Operator, value), nil
		case flyqltype.Array:
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", colID, sqlIndex)
			if hasTransformers {
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return formatLikeSQL(leafExpr, expr.Operator, value), nil
		case flyqltype.Struct:
			structPath := expr.Key.Segments[1:]
			structColumn := quoteStructPath(structPath)
			leafExpr := fmt.Sprintf("%s.%s", colID, structColumn)
			if hasTransformers {
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return formatLikeSQL(leafExpr, expr.Operator, value), nil
		default:
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	if rhsResolved {
		colRef := colID
		if hasTransformers {
			if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
				return "", err
			}
			var err error
			colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
			if err != nil {
				return "", err
			}
		}
		return formatLikeSQL(colRef, expr.Operator, rhsRef), nil
	}

	if column.FlyQLType() != "" && !hasTransformers {
		if err := ValidateOperation(expr.Value, column.FlyQLType(), expr.Operator); err != nil {
			return "", err
		}
	}

	colRef := colID
	if hasTransformers {
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		var err error
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
	}
	return formatLikeSQL(colRef, expr.Operator, value), nil
}

func truthyExpressionToSQL(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	hasTransformers := len(expr.Key.Transformers) > 0

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("%s->%s", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(fmt.Sprintf("cast(%s as string)", leafExpr), expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
				return common.TruthySQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil)), nil
			}
			return fmt.Sprintf("(%s IS NOT NULL)", leafExpr), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(element_at(%s, %s) IS NOT NULL AND %s)",
				getIdentifier(column), escapedMapKey, common.TruthyValueSQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil))), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(array_length(%s) >= %d AND %s)",
				getIdentifier(column), sqlIndex, common.TruthyValueSQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil))), nil
		} else if column.FlyQLType() == flyqltype.Struct {
			structPath := expr.Key.Segments[1:]
			structColumn := quoteStructPath(structPath)
			leafExpr := fmt.Sprintf("%s.%s", getIdentifier(column), structColumn)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return common.TruthySQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil)), nil
		} else if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("parse_json(%s)->%s", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(fmt.Sprintf("cast(%s as string)", leafExpr), expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
				return fmt.Sprintf("(json_exists(parse_json(%s), %s) AND %s)",
					getIdentifier(column), jsonPathStr, common.TruthyValueSQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, registry))), nil
			}
			return fmt.Sprintf("(json_exists(parse_json(%s), %s) AND %s != '')",
				getIdentifier(column), jsonPathStr, leafExpr), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	if hasTransformers {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		colRef, err := applyTransformerSQL(getIdentifier(column), expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
		// The transformer chain sets the type of the value.
		return common.TruthySQL(colRef, common.TransformerOutputType(expr.Key.Transformers, registry)), nil
	}

	if column.FlyQLType() == flyqltype.JSONString {
		return fmt.Sprintf("(%s IS NOT NULL AND %s != '' AND json_length(%s) > 0)",
			getIdentifier(column), getIdentifier(column), getIdentifier(column)), nil
	}

	switch column.FlyQLType() {
	case flyqltype.Bool:
		return getIdentifier(column), nil
	case flyqltype.String:
		return fmt.Sprintf("(%s IS NOT NULL AND %s != '')", getIdentifier(column), getIdentifier(column)), nil
	case flyqltype.Int, flyqltype.Float:
		return fmt.Sprintf("(%s IS NOT NULL AND %s != 0)", getIdentifier(column), getIdentifier(column)), nil
	case flyqltype.Date:
		return fmt.Sprintf("(%s IS NOT NULL)", getIdentifier(column)), nil
	default:
		return fmt.Sprintf("(%s IS NOT NULL)", getIdentifier(column)), nil
	}
}

func falsyExpressionToSQL(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	expr, err := resolveNestedKey(expr, columns)
	if err != nil {
		return "", err
	}
	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	hasTransformers := len(expr.Key.Transformers) > 0

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("%s->%s", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(fmt.Sprintf("cast(%s as string)", leafExpr), expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
				return common.FalsySQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil)), nil
			}
			return fmt.Sprintf("(%s IS NULL)", leafExpr), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(element_at(%s, %s) IS NULL OR %s)",
				getIdentifier(column), escapedMapKey, common.FalsyChainValueSQL(leafExpr, expr.Key.Transformers, nil)), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(array_length(%s) < %d OR %s)",
				getIdentifier(column), sqlIndex, common.FalsyChainValueSQL(leafExpr, expr.Key.Transformers, nil)), nil
		} else if column.FlyQLType() == flyqltype.Struct {
			structPath := expr.Key.Segments[1:]
			structColumn := quoteStructPath(structPath)
			leafExpr := fmt.Sprintf("%s.%s", getIdentifier(column), structColumn)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
			}
			return common.FalsySQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil)), nil
		} else if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			pathParts, err := quoteJSONPathParts(jsonPath)
			if err != nil {
				return "", err
			}
			jsonPathStr := strings.Join(pathParts, "->")
			leafExpr := fmt.Sprintf("parse_json(%s)->%s", getIdentifier(column), jsonPathStr)
			if hasTransformers {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(fmt.Sprintf("cast(%s as string)", leafExpr), expr.Key.Transformers, "starrocks", registry)
				if err != nil {
					return "", err
				}
				return fmt.Sprintf("(%s IS NULL OR NOT json_exists(parse_json(%s), %s) OR %s)",
					getIdentifier(column), getIdentifier(column), jsonPathStr, common.FalsyChainValueSQL(leafExpr, expr.Key.Transformers, registry)), nil
			}
			return fmt.Sprintf("(%s IS NULL OR NOT json_exists(parse_json(%s), %s) OR %s = '')",
				getIdentifier(column), getIdentifier(column), jsonPathStr, leafExpr), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}
	if hasTransformers {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		colRef, err := applyTransformerSQL(getIdentifier(column), expr.Key.Transformers, "starrocks", registry)
		if err != nil {
			return "", err
		}
		return common.FalsySQL(colRef, common.TransformerOutputType(expr.Key.Transformers, registry)), nil
	}

	if column.FlyQLType() == flyqltype.JSONString {
		return fmt.Sprintf("(%s IS NULL OR %s = '' OR json_length(%s) = 0)",
			getIdentifier(column), getIdentifier(column), getIdentifier(column)), nil
	}

	switch column.FlyQLType() {
	case flyqltype.Bool:
		return fmt.Sprintf("NOT %s", getIdentifier(column)), nil
	case flyqltype.String:
		return fmt.Sprintf("(%s IS NULL OR %s = '')", getIdentifier(column), getIdentifier(column)), nil
	case flyqltype.Int, flyqltype.Float:
		return fmt.Sprintf("(%s IS NULL OR %s = 0)", getIdentifier(column), getIdentifier(column)), nil
	case flyqltype.Date:
		return fmt.Sprintf("(%s IS NULL)", getIdentifier(column)), nil
	default:
		return fmt.Sprintf("(%s IS NULL)", getIdentifier(column)), nil
	}
}

func ExpressionToSQL(expr *flyql.Expression, columns map[string]*Column, registry ...*transformers.TransformerRegistry) (string, error) {
	return ExpressionToSQLWithOptions(expr, columns, nil, registry...)
}

func ExpressionToSQLWithOptions(expr *flyql.Expression, columns map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (string, error) {
	return expressionToSQL(expr, expandColumns(columns), options, registry...)
}

// expressionToSQL generates the SQL of one expression. `columns` must come
// from expandColumns.
func expressionToSQL(expr *flyql.Expression, columns map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (string, error) {
	if expr.ValueType == literal.Constant {
		if expr.Value == true {
			return "TRUE", nil
		}
		return "FALSE", nil
	}
	expr, err := resolveNestedKey(expr, columns)
	if err != nil {
		return "", err
	}
	if expr.ValueType == literal.Parameter {
		if p, ok := expr.Value.(*flyql.Parameter); ok {
			return "", fmt.Errorf("unbound parameter '$%s' — call BindParams() before generating SQL", p.Name)
		}
		return "", fmt.Errorf("unbound parameter — call BindParams() before generating SQL")
	}
	for _, v := range expr.Values {
		if p, ok := v.(*flyql.Parameter); ok {
			return "", fmt.Errorf("unbound parameter '$%s' in IN list — call BindParams() before generating SQL", p.Name)
		}
	}
	if fc, ok := expr.Value.(*flyql.FunctionCall); ok && len(fc.ParameterArgs) > 0 {
		return "", fmt.Errorf("unbound parameter(s) in function %s() — call BindParams() before generating SQL", fc.Name)
	}
	if err := common.RefuseUnboundArguments(expr.Key.Transformers); err != nil {
		return "", err
	}
	if err := checkValueColumns(expr, columns); err != nil {
		return "", err
	}
	var reg *transformers.TransformerRegistry
	if len(registry) > 0 && registry[0] != nil {
		reg = registry[0]
	} else {
		reg = transformers.DefaultRegistry()
	}
	if expr.Operator == flyql.OpTruthy {
		return truthyExpressionToSQL(expr, columns)
	}
	if expr.Operator == flyql.OpIn || expr.Operator == flyql.OpNotIn {
		return inExpressionToSQL(expr, columns)
	}
	if expr.Operator == flyql.OpHas || expr.Operator == flyql.OpNotHas {
		return hasExpressionToSQL(expr, columns)
	}
	if expr.Operator == flyql.OpLike || expr.Operator == flyql.OpNotLike || expr.Operator == flyql.OpILike || expr.Operator == flyql.OpNotILike {
		return likeExpressionToSQL(expr, columns, reg)
	}
	if err := validateOperator(expr.Operator); err != nil {
		return "", err
	}
	if expr.Key.IsSegmented() {
		return expressionToSQLSegmented(expr, columns)
	}
	return expressionToSQLSimpleWithOptions(expr, columns, reg, options)
}

func findSingleLeafExpression(node *flyql.Node) *flyql.Expression {
	if node == nil {
		return nil
	}
	if node.Negated {
		return nil
	}
	if node.Expression != nil {
		return node.Expression
	}
	if node.Left != nil && node.Right == nil {
		return findSingleLeafExpression(node.Left)
	}
	if node.Right != nil && node.Left == nil {
		return findSingleLeafExpression(node.Right)
	}
	return nil
}

func ToSQLWhereWithOptions(root *flyql.Node, columns map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (string, error) {
	columns = expandColumns(columns)
	if err := common.CheckTransformerSQL(root, columns, columnInfo, "starrocks", registry); err != nil {
		return "", err
	}
	text, _, err := toSQLWhereInternal(root, columns, options, registry...)
	return text.String(), err
}

func ToSQLWhere(root *flyql.Node, columns map[string]*Column, registry ...*transformers.TransformerRegistry) (string, error) {
	return ToSQLWhereWithOptions(root, columns, nil, registry...)
}

func columnInfo(column *Column) (string, flyqltype.Type) {
	if column == nil {
		return "", ""
	}
	return column.RawIdentifier, column.FlyQLType()
}

func toSQLWhereInternal(root *flyql.Node, columns map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (common.Fragments, string, error) {
	if root == nil {
		return nil, "", nil
	}

	opts := options
	if opts == nil {
		opts = NewGeneratorOptions()
	}

	var text common.Fragments
	var effectiveOp string
	isNegated := root.Negated

	if root.Expression != nil {
		if isNegated && root.Expression.Operator == flyql.OpTruthy {
			sql, err := falsyExpressionToSQL(root.Expression, columns)
			if err != nil {
				return nil, "", err
			}
			text = common.NewFragments(sql)
			isNegated = false
		} else {
			sql, err := expressionToSQL(root.Expression, columns, opts, registry...)
			if err != nil {
				return nil, "", err
			}
			text = common.NewFragments(sql)
		}
	} else if isNegated && root.Expression == nil && !(root.Left != nil && root.Right != nil) {
		child := root.Left
		if child == nil {
			child = root.Right
		}
		if leafExpr := findSingleLeafExpression(child); leafExpr != nil && leafExpr.Operator == flyql.OpTruthy {
			sql, err := falsyExpressionToSQL(leafExpr, columns)
			if err != nil {
				return nil, "", err
			}
			return common.NewFragments(sql), "", nil
		}
	}

	var left, right common.Fragments
	var leftOp, rightOp string
	var err error

	if root.Left != nil {
		left, leftOp, err = toSQLWhereInternal(root.Left, columns, opts, registry...)
		if err != nil {
			return nil, "", err
		}
	}

	if root.Right != nil {
		right, rightOp, err = toSQLWhereInternal(root.Right, columns, opts, registry...)
		if err != nil {
			return nil, "", err
		}
	}

	if len(left) > 0 && len(right) > 0 {
		if err := validateBoolOperator(root.BoolOperator); err != nil {
			return nil, "", err
		}
		parentOp := root.BoolOperator
		text = common.JoinConditions(left, right, leftOp, rightOp, parentOp, boolOpToSQL[parentOp], opts.indentUnit(), opts.Format)
		effectiveOp = parentOp
	} else if len(left) > 0 {
		text = left
		effectiveOp = leftOp
	} else if len(right) > 0 {
		text = right
		effectiveOp = rightOp
	}

	if isNegated && len(text) > 0 {
		text = common.Negate(text, opts.indentUnit(), opts.Format)
		effectiveOp = ""
	}

	return text, effectiveOp, nil
}
