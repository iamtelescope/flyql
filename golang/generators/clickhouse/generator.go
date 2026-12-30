package clickhouse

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

var operatorToClickHouseFunc = map[string]string{
	flyql.OpEquals:          "equals",
	flyql.OpNotEquals:       "notEquals",
	flyql.OpRegex:           "match",
	flyql.OpNotRegex:        "match",
	flyql.OpGreater:         "greater",
	flyql.OpLess:            "less",
	flyql.OpGreaterOrEquals: "greaterOrEquals",
	flyql.OpLessOrEquals:    "lessOrEquals",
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

var jsonKeyPattern = regexp.MustCompile(`^[a-zA-Z_][.a-zA-Z0-9_-]*$`)

var escapeCharsMap = map[rune]string{
	'\b':   "\\b",
	'\f':   "\\f",
	'\r':   "\\r",
	'\n':   "\\n",
	'\t':   "\\t",
	'\x00': "\\0",
	'\a':   "\\a",
	'\v':   "\\v",
	'\\':   "\\\\",
	'\'':   "\\'",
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

var durationUnitToClickHouse = map[string]string{
	"s": "SECOND",
	"m": "MINUTE",
	"h": "HOUR",
	"d": "DAY",
}

func functionCallToClickHouseSQL(fc *flyql.FunctionCall, defaultTz string) (string, error) {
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
			chUnit, ok := durationUnitToClickHouse[unit]
			if !ok {
				return "", fmt.Errorf("unsupported duration unit: %s", unit)
			}
			parts = append(parts, fmt.Sprintf("INTERVAL %d %s", val, chUnit))
		}
		return "(now() - " + strings.Join(parts, " - ") + ")", nil

	case "now":
		return "now()", nil

	case "today":
		tz := resolveTz(fc.Timezone)
		return fmt.Sprintf("toDate(toTimezone(now(), %s))", escapeStringValue(tz)), nil

	case "startOf":
		tz := resolveTz(fc.Timezone)
		escapedTz := escapeStringValue(tz)
		switch fc.Unit {
		case "day":
			return fmt.Sprintf("toStartOfDay(toTimezone(now(), %s))", escapedTz), nil
		case "week":
			return fmt.Sprintf("toStartOfWeek(toTimezone(now(), %s), 1)", escapedTz), nil
		case "month":
			return fmt.Sprintf("toStartOfMonth(toTimezone(now(), %s))", escapedTz), nil
		default:
			return "", fmt.Errorf("unsupported startOf unit: %s", fc.Unit)
		}

	default:
		return "", fmt.Errorf("unsupported function: %s", fc.Name)
	}
}

var datetimeTypeRE = regexp.MustCompile(`(?i)^\s*(?:(?:nullable|lowcardinality)\s*\(\s*)*(?:datetime|datetime32|datetime64|timestamp)\s*(?:[()]|$)`)

var datetimeWithZoneRE = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.([0-9]{1,9}))?(?:Z|[+-][0-9]{2}:?[0-9]{2})$`)

// zonedDatetimeScale returns the number of fraction digits of a text with Z or
// an offset that is compared with a DateTime column. The result is false for
// all other values.
func zonedDatetimeScale(value any, expr *flyql.Expression, column *Column) (int, bool) {
	text, ok := value.(string)
	if !ok || expr.Key.IsSegmented() || len(expr.Key.Transformers) > 0 || !datetimeTypeRE.MatchString(column.RawType()) {
		return 0, false
	}
	match := datetimeWithZoneRE.FindStringSubmatch(text)
	if match == nil {
		return 0, false
	}
	return len(strings.TrimRight(match[1], "0")), true
}

// escapeValueForColumn returns the SQL of a value to compare with a column.
// ClickHouse does not read Z or an offset in a text for a DateTime column, so
// such a text needs a function.
func escapeValueForColumn(value any, expr *flyql.Expression, column *Column) (string, error) {
	escaped, err := EscapeParam(value)
	if err != nil {
		return "", err
	}
	if scale, ok := zonedDatetimeScale(value, expr, column); ok {
		return fmt.Sprintf("parseDateTime64BestEffort(%s, %d)", escaped, scale), nil
	}
	return escaped, nil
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

func getIdentifier(column *Column) string {
	if column.RawIdentifier != "" {
		return column.RawIdentifier
	}
	return column.Name
}

// ClickHouse reads backslash escapes in a backtick identifier, so a backslash
// before the closing backtick would keep the identifier open. Double the
// backslash first, then the backtick.
func quoteAlias(alias string) string {
	escaped := strings.ReplaceAll(alias, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, "`", "``")
	return "`" + escaped + "`"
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

func ExpressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column, registry ...*transformers.TransformerRegistry) (string, error) {
	return ExpressionToSQLWhereWithOptions(expr, columns, nil, registry...)
}

func ExpressionToSQLWhereWithOptions(expr *flyql.Expression, columns map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (string, error) {
	return expressionToSQLWhere(expr, expandColumns(columns), options, registry...)
}

// expressionToSQLWhere generates the SQL of one expression. `columns` must
// come from expandColumns.
func expressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (string, error) {
	if expr.ValueType == literal.Constant {
		if expr.Value == true {
			return "1", nil
		}
		return "0", nil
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
		return truthyExpressionToSQLWhere(expr, columns)
	}
	if expr.Operator == flyql.OpIn || expr.Operator == flyql.OpNotIn {
		return inExpressionToSQLWhere(expr, columns)
	}
	if expr.Operator == flyql.OpHas || expr.Operator == flyql.OpNotHas {
		return hasExpressionToSQLWhere(expr, columns)
	}
	if expr.Operator == flyql.OpLike || expr.Operator == flyql.OpNotLike || expr.Operator == flyql.OpILike || expr.Operator == flyql.OpNotILike {
		return likeExpressionToSQLWhere(expr, columns, reg)
	}
	if err := validateOperator(expr.Operator); err != nil {
		return "", err
	}
	if expr.Key.IsSegmented() {
		return expressionToSQLSegmented(expr, columns)
	}
	return expressionToSQLSimpleWithOptions(expr, columns, reg, options)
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

func inExpressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column) (string, error) {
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
			if ref, ok := resolveRhsColumnRef(fmt.Sprintf("%v", v), columns); ok {
				valueParts[i] = ref
				continue
			}
		}
		escaped, err := escapeValueForColumn(v, expr, column)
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

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts := make([]string, len(jsonPath))
			for i, part := range jsonPath {
				pathParts[i] = fmt.Sprintf("`%s`", part)
			}
			pathExpr := strings.Join(pathParts, ".")
			colIdent := getIdentifier(column)
			pathAccess := fmt.Sprintf("%s.%s", colIdent, pathExpr)
			leafExpr := fmt.Sprintf("toString(%s)", pathAccess)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			text := fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL)
			if isNotIn {
				text = fmt.Sprintf("(%s IS NOT NULL AND %s)", pathAccess, text)
			}
			return text, nil
		} else if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			jsonPathParts := make([]string, len(jsonPath))
			for i, p := range jsonPath {
				escaped, err := EscapeParam(p)
				if err != nil {
					return "", err
				}
				jsonPathParts[i] = escaped
			}
			jsonPathStr := strings.Join(jsonPathParts, ", ")
			colIdent := getIdentifier(column)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err := applyTransformerSQL(
					jsonStringLeaf(colIdent, jsonPathStr, expr.Key.Transformers, registry),
					expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				text := fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL)
				if isNotIn {
					text = fmt.Sprintf("(JSONHas(%s, %s) AND %s)", colIdent, jsonPathStr, text)
				}
				return text, nil
			}
			multiIf := []string{
				fmt.Sprintf("JSONType(%s, %s) = 'String', JSONExtractString(%s, %s) IN (%s)",
					colIdent, jsonPathStr, colIdent, jsonPathStr, valuesSQL),
			}
			valuesAreNumeric := len(expr.ValuesTypes) > 0
			for _, vt := range expr.ValuesTypes {
				if vt != literal.Integer && vt != literal.BigInt && vt != literal.Float {
					valuesAreNumeric = false
					break
				}
			}
			if valuesAreNumeric {
				multiIf = append(multiIf,
					fmt.Sprintf("JSONType(%s, %s) = 'Int64', JSONExtractInt(%s, %s) IN (%s)",
						colIdent, jsonPathStr, colIdent, jsonPathStr, valuesSQL),
					fmt.Sprintf("JSONType(%s, %s) = 'Double', JSONExtractFloat(%s, %s) IN (%s)",
						colIdent, jsonPathStr, colIdent, jsonPathStr, valuesSQL),
					fmt.Sprintf("JSONType(%s, %s) = 'Bool', JSONExtractBool(%s, %s) IN (%s)",
						colIdent, jsonPathStr, colIdent, jsonPathStr, valuesSQL),
				)
			}
			fallback := "0"
			if isNotIn {
				fallback = "1"
			}
			multiIf = append(multiIf, fallback)
			notPrefix := ""
			if isNotIn {
				notPrefix = "NOT "
			}
			text := fmt.Sprintf("%smultiIf(%s)", notPrefix, strings.Join(multiIf, ","))
			if isNotIn {
				text = fmt.Sprintf("(JSONHas(%s, %s) AND %s)", colIdent, jsonPathStr, text)
			}
			return text, nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			result := fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL)
			if isNotIn {
				result = fmt.Sprintf("(mapContains(%s, %s) AND %s)", getIdentifier(column), escapedMapKey, result)
			}
			return result, nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			result := fmt.Sprintf("%s %s (%s)", leafExpr, sqlOp, valuesSQL)
			if isNotIn {
				result = fmt.Sprintf("(length(%s) >= %d AND %s)", getIdentifier(column), sqlIndex, result)
			}
			return result, nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	colRef := getIdentifier(column)
	if len(expr.Key.Transformers) > 0 {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		var err error
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
		if err != nil {
			return "", err
		}
	}
	// `DateTime IN (...)` does not accept a value with a fraction.
	maxScale := 0
	for _, v := range expr.Values {
		if scale, ok := zonedDatetimeScale(v, expr, column); ok && scale > maxScale {
			maxScale = scale
		}
	}
	if maxScale > 0 && !strings.Contains(strings.ToLower(column.RawType()), "datetime64") {
		colRef = fmt.Sprintf("toDateTime64(%s, %d)", colRef, maxScale)
	}
	return fmt.Sprintf("%s %s (%s)", colRef, sqlOp, valuesSQL), nil
}

func hasExpressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	isNotHas := expr.Operator == flyql.OpNotHas

	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	var value string
	var err error
	if expr.ValueType == literal.Column {
		if ref, ok := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); ok {
			value = ref
		} else {
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
	} else {
		value, err = EscapeParam(expr.Value)
		if err != nil {
			return "", err
		}
	}

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts := make([]string, len(jsonPath))
			for i, part := range jsonPath {
				pathParts[i] = fmt.Sprintf("`%s`", part)
			}
			pathExpr := strings.Join(pathParts, ".")
			colIdent := getIdentifier(column)
			pathAccess := fmt.Sprintf("%s.%s", colIdent, pathExpr)
			leafExpr := fmt.Sprintf("toString(%s)", pathAccess)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("(%s IS NOT NULL AND position(%s, %s) = 0)", pathAccess, leafExpr, value), nil
			}
			return fmt.Sprintf("position(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			jsonPathParts := make([]string, len(jsonPath))
			for i, p := range jsonPath {
				escaped, err := EscapeParam(p)
				if err != nil {
					return "", err
				}
				jsonPathParts[i] = escaped
			}
			jsonPathStr := strings.Join(jsonPathParts, ", ")
			colIdent := getIdentifier(column)
			leafExpr := jsonStringLeaf(colIdent, jsonPathStr, expr.Key.Transformers, nil)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("(JSONHas(%s, %s) AND position(%s, %s) = 0)", colIdent, jsonPathStr, leafExpr, value), nil
			}
			return fmt.Sprintf("position(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("(mapContains(%s, %s) AND position(%s, %s) = 0)", getIdentifier(column), escapedMapKey, leafExpr, value), nil
			}
			return fmt.Sprintf("position(%s, %s) > 0", leafExpr, value), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			if isNotHas {
				return fmt.Sprintf("(length(%s) >= %d AND position(%s, %s) = 0)", getIdentifier(column), sqlIndex, leafExpr, value), nil
			}
			return fmt.Sprintf("position(%s, %s) > 0", leafExpr, value), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	colRef := getIdentifier(column)
	if len(expr.Key.Transformers) > 0 {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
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
			return fmt.Sprintf("NOT has(%s, %s)", colRef, value), nil
		}
		return fmt.Sprintf("has(%s, %s)", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.Map {
		if isNotHas {
			return fmt.Sprintf("NOT mapContains(%s, %s)", colRef, value), nil
		}
		return fmt.Sprintf("mapContains(%s, %s)", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.JSON {
		if isNotHas {
			return fmt.Sprintf("(%s IS NOT NULL AND NOT JSONHas(toJSONString(%s), %s))", colRef, colRef, value), nil
		}
		return fmt.Sprintf("JSONHas(toJSONString(%s), %s)", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.JSONString {
		if isNotHas {
			return fmt.Sprintf("(%s IS NOT NULL AND NOT JSONHas(%s, %s))", colRef, colRef, value), nil
		}
		return fmt.Sprintf("JSONHas(%s, %s)", colRef, value), nil
	} else if column.FlyQLType() == flyqltype.String {
		if isNotHas {
			return fmt.Sprintf("(%s IS NULL OR position(%s, %s) = 0)", colRef, colRef, value), nil
		}
		return fmt.Sprintf("position(%s, %s) > 0", colRef, value), nil
	} else {
		return "", fmt.Errorf("has operator is not supported for column type: %s", column.FlyQLType())
	}
}

func truthyExpressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	// Type-aware truthy checks:
	// - String: column IS NOT NULL AND column != ''
	// - Int/Float: column IS NOT NULL AND column != 0
	// - Bool: column (ClickHouse supports boolean expressions directly)
	// - Date: column IS NOT NULL

	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			jsonPathParts := make([]string, len(jsonPath))
			for i, p := range jsonPath {
				escaped, err := EscapeParam(p)
				if err != nil {
					return "", err
				}
				jsonPathParts[i] = escaped
			}
			jsonPathStr := strings.Join(jsonPathParts, ", ")
			leafExpr := jsonStringLeaf(getIdentifier(column), jsonPathStr, expr.Key.Transformers, nil)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(JSONHas(%s, %s) AND %s)",
				getIdentifier(column), jsonPathStr, common.TruthyValueSQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil))), nil
		} else if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts := make([]string, len(jsonPath))
			for i, part := range jsonPath {
				pathParts[i] = fmt.Sprintf("`%s`", part)
			}
			jsonPathStr := strings.Join(pathParts, ".")
			leafExpr := jsonTypeLeaf(fmt.Sprintf("%s.%s", getIdentifier(column), jsonPathStr), expr.Key.Transformers)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				return common.TruthySQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, registry)), nil
			}
			return fmt.Sprintf("(%s IS NOT NULL)", leafExpr), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(mapContains(%s, %s) AND %s)",
				getIdentifier(column), escapedMapKey, common.TruthyValueSQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil))), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(length(%s) >= %d AND %s)",
				getIdentifier(column), sqlIndex, common.TruthyValueSQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, nil))), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	if len(expr.Key.Transformers) > 0 {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		colRef, err := applyTransformerSQL(getIdentifier(column), expr.Key.Transformers, "clickhouse", registry)
		if err != nil {
			return "", err
		}
		// The transformer chain sets the type of the value.
		return common.TruthySQL(colRef, common.TransformerOutputType(expr.Key.Transformers, registry)), nil
	}

	if column.FlyQLType() == flyqltype.JSONString {
		return fmt.Sprintf("(%s IS NOT NULL AND %s != '' AND JSONLength(%s) > 0)",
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

func falsyExpressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	expr, err := resolveNestedKey(expr, columns)
	if err != nil {
		return "", err
	}
	// Type-aware falsy checks (negation of truthy):
	// - String: column IS NULL OR column = ''
	// - Int/Float: column IS NULL OR column = 0
	// - Bool: NOT column (handles NULL correctly in ClickHouse)
	// - Date: column IS NULL

	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	if expr.Key.IsSegmented() {
		if column.FlyQLType() == flyqltype.JSONString {
			jsonPath := expr.Key.Segments[1:]
			jsonPathParts := make([]string, len(jsonPath))
			for i, p := range jsonPath {
				escaped, err := EscapeParam(p)
				if err != nil {
					return "", err
				}
				jsonPathParts[i] = escaped
			}
			jsonPathStr := strings.Join(jsonPathParts, ", ")
			leafExpr := jsonStringLeaf(getIdentifier(column), jsonPathStr, expr.Key.Transformers, nil)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(NOT JSONHas(%s, %s) OR %s)",
				getIdentifier(column), jsonPathStr, common.FalsyChainValueSQL(leafExpr, expr.Key.Transformers, nil)), nil
		} else if column.FlyQLType() == flyqltype.JSON {
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts := make([]string, len(jsonPath))
			for i, part := range jsonPath {
				pathParts[i] = fmt.Sprintf("`%s`", part)
			}
			jsonPathStr := strings.Join(pathParts, ".")
			leafExpr := jsonTypeLeaf(fmt.Sprintf("%s.%s", getIdentifier(column), jsonPathStr), expr.Key.Transformers)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				return common.FalsySQL(leafExpr, common.TransformerOutputType(expr.Key.Transformers, registry)), nil
			}
			return fmt.Sprintf("(%s IS NULL)", leafExpr), nil
		} else if column.FlyQLType() == flyqltype.Map {
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(NOT mapContains(%s, %s) OR %s)",
				getIdentifier(column), escapedMapKey, common.FalsyChainValueSQL(leafExpr, expr.Key.Transformers, nil)), nil
		} else if column.FlyQLType() == flyqltype.Array {
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("(length(%s) < %d OR %s)",
				getIdentifier(column), sqlIndex, common.FalsyChainValueSQL(leafExpr, expr.Key.Transformers, nil)), nil
		} else {
			return "", fmt.Errorf("path search for unsupported column type")
		}
	}

	if len(expr.Key.Transformers) > 0 {
		registry := transformers.DefaultRegistry()
		if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
			return "", err
		}
		colRef, err := applyTransformerSQL(getIdentifier(column), expr.Key.Transformers, "clickhouse", registry)
		if err != nil {
			return "", err
		}
		return common.FalsySQL(colRef, common.TransformerOutputType(expr.Key.Transformers, registry)), nil
	}

	if column.FlyQLType() == flyqltype.JSONString {
		return fmt.Sprintf("(%s IS NULL OR %s = '' OR JSONLength(%s) = 0)",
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

func applyTransformerSQL(columnRef string, keyTransformers []flyql.Transformer, dialect string, registry *transformers.TransformerRegistry) (string, error) {
	return common.ApplyTransformerSQL(columnRef, keyTransformers, dialect, registry)
}

// jsonStringLeaf returns the SQL that reads a value from a JSON text column.
// JSONExtractString gives ” for a JSON number. When the first transformer
// accepts any input (a cast), the leaf also reads the raw text of a value
// that is not a string, so that a JSON number can be cast.
func jsonStringLeaf(colIdent, jsonPathStr string, keyTransformers []flyql.Transformer, registry *transformers.TransformerRegistry) string {
	text := fmt.Sprintf("JSONExtractString(%s, %s)", colIdent, jsonPathStr)
	if common.TransformerInputType(keyTransformers, registry) != flyqltype.Any {
		return text
	}
	return fmt.Sprintf("if(JSONType(%s, %s) = 'String', %s, JSONExtractRaw(%s, %s))",
		colIdent, jsonPathStr, text, colIdent, jsonPathStr)
}

// jsonTypeLeaf returns the SQL that reads a path of a JSON column for a
// transformer chain. A cast of the dynamic value of the path would also
// convert a boolean, so when the first transformer accepts any input (a
// cast), the leaf is the text of the value.
func jsonTypeLeaf(pathAccess string, keyTransformers []flyql.Transformer) string {
	if common.TransformerInputType(keyTransformers, nil) != flyqltype.Any {
		return pathAccess
	}
	return fmt.Sprintf("toString(%s)", pathAccess)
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

var likeOpToSQL = map[string]string{
	flyql.OpLike:     "LIKE",
	flyql.OpNotLike:  "NOT LIKE",
	flyql.OpILike:    "ILIKE",
	flyql.OpNotILike: "NOT ILIKE",
}

var likeOpToFunc = map[string]string{
	flyql.OpLike:     "like",
	flyql.OpNotLike:  "notLike",
	flyql.OpILike:    "ilike",
	flyql.OpNotILike: "notILike",
}

func likeExpressionToSQLWhere(expr *flyql.Expression, columns map[string]*Column, registry *transformers.TransformerRegistry) (string, error) {
	columnName := expr.Key.Segments[0]
	column, ok := columns[columnName]
	if !ok {
		return "", fmt.Errorf("unknown column: %s", columnName)
	}

	sqlOp, ok := likeOpToSQL[expr.Operator]
	if !ok {
		return "", fmt.Errorf("unsupported like operator: %s", expr.Operator)
	}
	funcName := likeOpToFunc[expr.Operator]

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

	isNegatedLike := expr.Operator == flyql.OpNotLike || expr.Operator == flyql.OpNotILike
	if expr.Key.IsSegmented() {
		switch column.FlyQLType() {
		case flyqltype.JSONString:
			jsonPath := expr.Key.Segments[1:]
			jsonPathParts := make([]string, len(jsonPath))
			for i, p := range jsonPath {
				escaped, err := EscapeParam(p)
				if err != nil {
					return "", err
				}
				jsonPathParts[i] = escaped
			}
			jsonPathStr := strings.Join(jsonPathParts, ", ")
			var text string
			if hasTransformers {
				leafExpr, err := applyTransformerSQL(
					jsonStringLeaf(colID, jsonPathStr, expr.Key.Transformers, registry),
					expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				text = fmt.Sprintf("%s(%s, %s)", funcName, leafExpr, value)
			} else {
				text = fmt.Sprintf(
					"multiIf(JSONType(%s, %s) = 'String', %s(JSONExtractString(%s, %s), %s),0)",
					colID, jsonPathStr, funcName, colID, jsonPathStr, value,
				)
			}
			if isNegatedLike {
				text = fmt.Sprintf("(JSONHas(%s, %s) AND %s)", colID, jsonPathStr, text)
			}
			return text, nil
		case flyqltype.JSON:
			jsonPath := expr.Key.Segments[1:]
			for _, part := range jsonPath {
				if err := validateJSONPathPart(part); err != nil {
					return "", err
				}
			}
			pathParts := make([]string, len(jsonPath))
			for i, part := range jsonPath {
				pathParts[i] = fmt.Sprintf("`%s`", part)
			}
			jsonPathStr := strings.Join(pathParts, ".")
			leafExpr := jsonTypeLeaf(fmt.Sprintf("%s.%s", colID, jsonPathStr), expr.Key.Transformers)
			if hasTransformers {
				var err error
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			return fmt.Sprintf("%s %s %s", leafExpr, sqlOp, value), nil
		case flyqltype.Map:
			mapKey := strings.Join(expr.Key.Segments[1:], ".")
			escapedMapKey, err := EscapeParam(mapKey)
			if err != nil {
				return "", err
			}
			leafExpr := fmt.Sprintf("%s[%s]", colID, escapedMapKey)
			if hasTransformers {
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			result := fmt.Sprintf("%s(%s, %s)", funcName, leafExpr, value)
			if isNegatedLike {
				result = fmt.Sprintf("(mapContains(%s, %s) AND %s)", colID, escapedMapKey, result)
			}
			return result, nil
		case flyqltype.Array:
			arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
			arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
			if err != nil {
				return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
			}
			sqlIndex := arrayIndex + 1
			leafExpr := fmt.Sprintf("%s[%d]", colID, sqlIndex)
			if hasTransformers {
				leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
			}
			result := fmt.Sprintf("%s(%s, %s)", funcName, leafExpr, value)
			if isNegatedLike {
				result = fmt.Sprintf("(length(%s) >= %d AND %s)", colID, sqlIndex, result)
			}
			return result, nil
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
			colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
			if err != nil {
				return "", err
			}
		}
		return fmt.Sprintf("%s %s %s", colRef, sqlOp, rhsRef), nil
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
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
		if err != nil {
			return "", err
		}
	}
	return fmt.Sprintf("%s %s %s", colRef, sqlOp, value), nil
}

func isNullComparison(expr *flyql.Expression) bool {
	return expr.ValueType == literal.Null && (expr.Operator == flyql.OpEquals || expr.Operator == flyql.OpNotEquals)
}

func expressionToSQLSegmented(expr *flyql.Expression, columns map[string]*Column) (string, error) {
	if expr.ValueType == literal.Function {
		return "", fmt.Errorf("temporal functions are not supported with segmented keys")
	}
	reverseOperator := ""
	if expr.Operator == flyql.OpNotRegex {
		reverseOperator = "NOT "
	}

	funcName := operatorToClickHouseFunc[expr.Operator]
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

	if column.FlyQLType() == flyqltype.JSONString {
		jsonPath := expr.Key.Segments[1:]
		jsonPathParts := make([]string, len(jsonPath))
		for i, p := range jsonPath {
			escaped, err := EscapeParam(p)
			if err != nil {
				return "", err
			}
			jsonPathParts[i] = escaped
		}
		jsonPathStr := strings.Join(jsonPathParts, ", ")
		colIdent := getIdentifier(column)

		if isNullComparison(expr) {
			// JSONExtractString gives '' for a missing key and for a JSON
			// null, so the test uses the presence and the type of the
			// value. A transformer can also give null (a cast of a value that
			// is not a number), so its result is tested too.
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err := applyTransformerSQL(
					jsonStringLeaf(colIdent, jsonPathStr, expr.Key.Transformers, registry),
					expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				if expr.Operator == flyql.OpEquals {
					return fmt.Sprintf("(NOT JSONHas(%s, %s) OR JSONType(%s, %s) = 'Null' OR %s IS NULL)", colIdent, jsonPathStr, colIdent, jsonPathStr, leafExpr), nil
				}
				return fmt.Sprintf("(JSONHas(%s, %s) AND JSONType(%s, %s) != 'Null' AND %s IS NOT NULL)", colIdent, jsonPathStr, colIdent, jsonPathStr, leafExpr), nil
			}
			if expr.Operator == flyql.OpEquals {
				return fmt.Sprintf("(NOT JSONHas(%s, %s) OR JSONType(%s, %s) = 'Null')", colIdent, jsonPathStr, colIdent, jsonPathStr), nil
			}
			return fmt.Sprintf("(JSONHas(%s, %s) AND JSONType(%s, %s) != 'Null')", colIdent, jsonPathStr, colIdent, jsonPathStr), nil
		}

		var rhsRef string
		if expr.ValueType == literal.Column {
			if ref, ok := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); ok {
				rhsRef = ref
			}
		}
		var text string
		if rhsRef != "" {
			leafExpr := fmt.Sprintf("JSONExtractString(%s, %s)", colIdent, jsonPathStr)
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr = jsonStringLeaf(colIdent, jsonPathStr, expr.Key.Transformers, registry)
				transformed, err := applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				leafExpr = transformed
			}
			text = fmt.Sprintf("%s%s(%s, %s)", reverseOperator, funcName, leafExpr, rhsRef)
		} else {
			strValue, err := EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
			if len(expr.Key.Transformers) > 0 {
				registry := transformers.DefaultRegistry()
				leafExpr, err := applyTransformerSQL(
					jsonStringLeaf(colIdent, jsonPathStr, expr.Key.Transformers, registry),
					expr.Key.Transformers, "clickhouse", registry)
				if err != nil {
					return "", err
				}
				text = fmt.Sprintf("%s%s(%s, %s)", reverseOperator, funcName, leafExpr, strValue)
			} else {
				multiIf := []string{
					fmt.Sprintf("JSONType(%s, %s) = 'String', %s(JSONExtractString(%s, %s), %s)",
						colIdent, jsonPathStr, funcName, colIdent, jsonPathStr, strValue),
				}

				if (expr.ValueType == literal.Integer || expr.ValueType == literal.BigInt || expr.ValueType == literal.Float) && expr.Operator != flyql.OpRegex && expr.Operator != flyql.OpNotRegex {
					numValue := fmt.Sprintf("%v", expr.Value)
					multiIf = append(multiIf,
						fmt.Sprintf("JSONType(%s, %s) = 'Int64', %s(JSONExtractInt(%s, %s), %s)",
							colIdent, jsonPathStr, funcName, colIdent, jsonPathStr, numValue),
						fmt.Sprintf("JSONType(%s, %s) = 'Double', %s(JSONExtractFloat(%s, %s), %s)",
							colIdent, jsonPathStr, funcName, colIdent, jsonPathStr, numValue),
						fmt.Sprintf("JSONType(%s, %s) = 'Bool', %s(JSONExtractBool(%s, %s), %s)",
							colIdent, jsonPathStr, funcName, colIdent, jsonPathStr, numValue),
					)
				}
				fallback := "0"
				if expr.Operator == flyql.OpNotRegex {
					fallback = "1"
				}
				multiIf = append(multiIf, fallback)
				text = fmt.Sprintf("%smultiIf(%s)", reverseOperator, strings.Join(multiIf, ","))
			}
		}
		if expr.Operator == flyql.OpNotEquals || expr.Operator == flyql.OpNotRegex {
			text = fmt.Sprintf("(JSONHas(%s, %s) AND %s)", colIdent, jsonPathStr, text)
		}
		return text, nil

	} else if column.FlyQLType() == flyqltype.JSON {
		jsonPath := expr.Key.Segments[1:]
		for _, part := range jsonPath {
			if err := validateJSONPathPart(part); err != nil {
				return "", err
			}
		}
		pathParts := make([]string, len(jsonPath))
		for i, part := range jsonPath {
			pathParts[i] = fmt.Sprintf("`%s`", part)
		}
		jsonPathStr := strings.Join(pathParts, ".")
		var value string
		if expr.ValueType == literal.Column {
			if colRef, ok := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); ok {
				value = colRef
			}
		} else {
			var err error
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
		leafExpr := jsonTypeLeaf(fmt.Sprintf("%s.%s", getIdentifier(column), jsonPathStr), expr.Key.Transformers)
		if len(expr.Key.Transformers) > 0 {
			registry := transformers.DefaultRegistry()
			var err error
			leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			if expr.Operator == flyql.OpEquals {
				return fmt.Sprintf("%s IS NULL", leafExpr), nil
			}
			return fmt.Sprintf("%s IS NOT NULL", leafExpr), nil
		}
		if expr.Operator == flyql.OpRegex {
			return fmt.Sprintf("match(toString(%s), %s)", leafExpr, value), nil
		}
		if expr.Operator == flyql.OpNotRegex {
			return fmt.Sprintf("(%s IS NOT NULL AND NOT match(toString(%s), %s))", leafExpr, leafExpr, value), nil
		}
		return fmt.Sprintf("%s %s %s", leafExpr, expr.Operator, value), nil

	} else if column.FlyQLType() == flyqltype.Map {
		mapKey := strings.Join(expr.Key.Segments[1:], ".")
		escapedMapKey, err := EscapeParam(mapKey)
		if err != nil {
			return "", err
		}
		var value string
		if expr.ValueType == literal.Column {
			if colRef, ok := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); ok {
				value = colRef
			}
		} else {
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
		leafExpr := fmt.Sprintf("%s[%s]", getIdentifier(column), escapedMapKey)
		if len(expr.Key.Transformers) > 0 {
			registry := transformers.DefaultRegistry()
			leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			// A map lookup gives the default value for a missing key, so
			// the test also uses the presence of the key.
			if expr.Operator == flyql.OpEquals {
				return fmt.Sprintf("(NOT mapContains(%s, %s) OR %s IS NULL)", getIdentifier(column), escapedMapKey, leafExpr), nil
			}
			return fmt.Sprintf("(mapContains(%s, %s) AND %s IS NOT NULL)", getIdentifier(column), escapedMapKey, leafExpr), nil
		}
		text := fmt.Sprintf("%s%s(%s, %s)", reverseOperator, funcName, leafExpr, value)
		if expr.Operator == flyql.OpNotEquals || expr.Operator == flyql.OpNotRegex {
			text = fmt.Sprintf("(mapContains(%s, %s) AND %s)", getIdentifier(column), escapedMapKey, text)
		}
		return text, nil

	} else if column.FlyQLType() == flyqltype.Array {
		arrayIndexStr := strings.Join(expr.Key.Segments[1:], ".")
		arrayIndex, err := common.ParseArrayIndex(arrayIndexStr)
		if err != nil {
			return "", fmt.Errorf("invalid array index, expected number: %s", arrayIndexStr)
		}
		sqlIndex := arrayIndex + 1
		var value string
		if expr.ValueType == literal.Column {
			if colRef, ok := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); ok {
				value = colRef
			}
		} else {
			value, err = EscapeParam(expr.Value)
			if err != nil {
				return "", err
			}
		}
		leafExpr := fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex)
		if len(expr.Key.Transformers) > 0 {
			registry := transformers.DefaultRegistry()
			leafExpr, err = applyTransformerSQL(leafExpr, expr.Key.Transformers, "clickhouse", registry)
			if err != nil {
				return "", err
			}
		}
		if isNullComparison(expr) {
			// An index after the end gives the default value, so the test
			// also uses the length of the array.
			if expr.Operator == flyql.OpEquals {
				return fmt.Sprintf("(length(%s) < %d OR %s IS NULL)", getIdentifier(column), sqlIndex, leafExpr), nil
			}
			return fmt.Sprintf("(length(%s) >= %d AND %s IS NOT NULL)", getIdentifier(column), sqlIndex, leafExpr), nil
		}
		text := fmt.Sprintf("%s%s(%s, %s)", reverseOperator, funcName, leafExpr, value)
		if expr.Operator == flyql.OpNotEquals || expr.Operator == flyql.OpNotRegex {
			text = fmt.Sprintf("(length(%s) >= %d AND %s)", getIdentifier(column), sqlIndex, text)
		}
		return text, nil

	} else {
		return "", fmt.Errorf("path search for unsupported column type")
	}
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
		value, err := functionCallToClickHouseSQL(fc, defaultTz)
		if err != nil {
			return "", err
		}
		colRef := getIdentifier(column)
		if len(expr.Key.Transformers) > 0 {
			if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
				return "", err
			}
			colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
			if err != nil {
				return "", err
			}
		}
		return fmt.Sprintf("%s %s %s", colRef, expr.Operator, value), nil
	}

	var rhsRef string
	if expr.ValueType == literal.Column {
		if ref, ok := resolveRhsColumnRef(fmt.Sprintf("%v", expr.Value), columns); ok {
			rhsRef = ref
		}
	}

	if rhsRef != "" {
		colRef := getIdentifier(column)
		if len(expr.Key.Transformers) > 0 {
			if err := validateTransformerChain(expr.Key.Transformers, registry); err != nil {
				return "", err
			}
			var err error
			colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
			if err != nil {
				return "", err
			}
		}
		switch expr.Operator {
		case flyql.OpRegex:
			return fmt.Sprintf("match(%s, %s)", colRef, rhsRef), nil
		case flyql.OpNotRegex:
			return fmt.Sprintf("NOT match(%s, %s)", colRef, rhsRef), nil
		default:
			return fmt.Sprintf("%s %s %s", colRef, expr.Operator, rhsRef), nil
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
		colRef, err = applyTransformerSQL(colRef, expr.Key.Transformers, "clickhouse", registry)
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
		return fmt.Sprintf("match(%s, %s)", colRef, value), nil

	case flyql.OpNotRegex:
		value, err := EscapeParam(fmt.Sprintf("%v", expr.Value))
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("NOT match(%s, %s)", colRef, value), nil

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
		escapedValue, err := escapeValueForColumn(expr.Value, expr, column)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("%s %s %s", colRef, expr.Operator, escapedValue), nil

	default:
		value, err := escapeValueForColumn(expr.Value, expr, column)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("%s %s %s", colRef, expr.Operator, value), nil
	}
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
	if err := common.CheckTransformerSQL(root, columns, columnInfo, "clickhouse", registry); err != nil {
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

// toSQLWhereInternal walks the WHERE tree and returns (text, effectiveOp, err).
// effectiveOp is "" for leaves and NOT-wrapped subtrees (atoms); otherwise it
// is the node's bool operator, or the propagated child op in a degenerate
// single-branch wrapper. Used by common.JoinConditions at the parent combine step
// to decide whether to add parens.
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
		// For negated truthy expressions, generate falsy SQL directly
		if isNegated && root.Expression.Operator == flyql.OpTruthy {
			sql, err := falsyExpressionToSQLWhere(root.Expression, columns)
			if err != nil {
				return nil, "", err
			}
			text = common.NewFragments(sql)
			isNegated = false // Already handled
		} else {
			sql, err := expressionToSQLWhere(root.Expression, columns, opts, registry...)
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
			sql, err := falsyExpressionToSQLWhere(leafExpr, columns)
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
