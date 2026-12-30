package flyql_test

import (
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/matcher"
)

var testModifiers = map[string]flyql.Modifier{
	"test_upper": {Name: "test_upper", Apply: func(value any) (string, error) {
		return strings.ToUpper(value.(string)), nil
	}},
	"test_regex_list": {Name: "test_regex_list", Raw: true, Apply: func(value any) (string, error) {
		var items []string
		for _, item := range value.([]any) {
			items = append(items, regexp.QuoteMeta(item.(string)))
		}
		return "(" + strings.Join(items, "|") + ")", nil
	}},
}

func TestParamsTemplates(t *testing.T) {
	for _, tc := range loadParamsCases(t, "templates") {
		if slices.Contains(tc.Modifiers, "test_not_a_string") {
			continue // The type of Apply does not permit it.
		}
		t.Run(tc.Name, func(t *testing.T) {
			expr := bindCase(t, tc)
			if expr == nil {
				return
			}
			if tc.ExpectedValue != nil && expr.Value != tc.ExpectedValue {
				t.Errorf("value = %q, want %q", expr.Value, tc.ExpectedValue)
			}
			if tc.ExpectedValues != nil && !reflect.DeepEqual(expr.Values, tc.ExpectedValues) {
				t.Errorf("values = %q, want %q", expr.Values, tc.ExpectedValues)
			}
			if tc.ExpectedArguments != nil && !reflect.DeepEqual(expr.Key.Transformers[0].Arguments, tc.ExpectedArguments) {
				t.Errorf("arguments = %q, want %q", expr.Key.Transformers[0].Arguments, tc.ExpectedArguments)
			}
		})
	}
}

func TestModifierRegistry(t *testing.T) {
	registry := flyql.DefaultModifierRegistry()
	if names := registry.Names(); !reflect.DeepEqual(names, []string{"raw"}) {
		t.Errorf("names = %v", names)
	}
	apply := func(any) (string, error) { return "", fmt.Errorf("apply failed") }
	for want, m := range map[string]flyql.Modifier{
		"already registered":    {Name: "raw", Apply: apply},
		"invalid modifier name": {Name: "a-b", Apply: apply},
		"no Apply function":     {Name: "b"},
	} {
		if err := registry.Register(m); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("error = %v, want %q", err, want)
		}
	}
	bind := func(query string, registry *flyql.ModifierRegistry) error {
		opts := flyql.BindOptions{Interpolate: true, Modifiers: registry}
		return flyql.BindParamsWithOptions(mustParse(t, query), map[string]any{"v": "x"}, opts)
	}
	// The host can remove the built-in modifier.
	if err := bind("a = '${v:raw}'", &flyql.ModifierRegistry{}); err == nil || err.Error() != "unknown template modifier: raw" {
		t.Errorf("error = %v", err)
	}
	if err := registry.Register(flyql.Modifier{Name: "bad", Apply: apply}); err != nil {
		t.Fatal(err)
	}
	if err := bind("a = '${v:bad}'", registry); err == nil || err.Error() != "apply failed" {
		t.Errorf("error = %v, want the error of Apply", err)
	}
}

func TestEscapedValueMatchesOnlyItself(t *testing.T) {
	for _, operator := range []string{"=", "like", "ilike", "~"} {
		for _, value := range []string{"a.b", "50%_", `a\b`, `a\`, "(x|y)$", "[^]", "a\nb"} {
			template := "${v}"
			if operator == "~" {
				template = "^${v}$"
			}
			root := mustParse(t, "a "+operator+" '"+template+"'")
			if err := flyql.BindParamsWithOptions(root, map[string]any{"v": value}, flyql.BindOptions{Interpolate: true}); err != nil {
				t.Fatal(err)
			}
			for text, want := range map[string]bool{value: true, value + "x": false, "aXb": false} {
				got, err := matcher.NewEvaluator().Evaluate(root, matcher.NewRecord(map[string]any{"a": text}))
				if err != nil || got != want {
					t.Errorf("%s %q on %q = %v %v, want %v", operator, value, text, got, err, want)
				}
			}
		}
	}
}

func TestHostBuiltArgumentIsReadAsAQuotedString(t *testing.T) {
	root := mustParse(t, "a|f('${v}') = 1")
	tr := &firstLeaf(root).Key.Transformers[0]
	tr.QuotedArguments = nil
	if err := flyql.BindParamsWithOptions(root, map[string]any{"v": "x"}, flyql.BindOptions{Interpolate: true}); err != nil {
		t.Fatal(err)
	}
	if tr.Arguments[0] != "x" {
		t.Errorf("argument = %q, want x", tr.Arguments[0])
	}
}
