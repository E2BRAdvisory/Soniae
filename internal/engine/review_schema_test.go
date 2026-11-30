package engine

import (
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func sortedKeys(m map[string]any) []string {
	k := make([]string, 0, len(m))
	for key := range m {
		k = append(k, key)
	}
	slices.Sort(k)
	return k
}

func jsonTags(t reflect.Type) []string {
	var tags []string
	for i := 0; i < t.NumField(); i++ {
		tags = append(tags, strings.Split(t.Field(i).Tag.Get("json"), ",")[0])
	}
	slices.Sort(tags)
	return tags
}

// checkObject asserts that a schema object lists exactly the JSON tags of the
// struct type, all required, with additionalProperties false.
func checkObject(t *testing.T, path string, schema map[string]any, typ reflect.Type) {
	t.Helper()
	props, _ := schema["properties"].(map[string]any)
	want := jsonTags(typ)
	if got := sortedKeys(props); !slices.Equal(got, want) {
		t.Errorf("%s: properties %v, struct tags %v", path, got, want)
	}
	var req []string
	for _, r := range schema["required"].([]any) {
		req = append(req, r.(string))
	}
	slices.Sort(req)
	if !slices.Equal(req, want) {
		t.Errorf("%s: required %v, want %v", path, req, want)
	}
	if schema["additionalProperties"] != false {
		t.Errorf("%s: additionalProperties must be false", path)
	}
}

func TestReviewSchemaMatchesReport(t *testing.T) {
	var root map[string]any
	if err := json.Unmarshal(ReviewSchema().Schema, &root); err != nil {
		t.Fatal(err)
	}
	checkObject(t, "root", root, reflect.TypeFor[domain.ReviewReport]())
	props := root["properties"].(map[string]any)
	checkObject(t, "sub_scores", props["sub_scores"].(map[string]any), reflect.TypeFor[domain.SubScores]())
	checkObject(t, "continuity_alerts", props["continuity_alerts"].(map[string]any)["items"].(map[string]any), reflect.TypeFor[domain.ContinuityAlert]())
	checkObject(t, "style_critiques", props["style_critiques"].(map[string]any)["items"].(map[string]any), reflect.TypeFor[domain.StyleCritique]())
}

func enumOf(t *testing.T, schema any) []string {
	t.Helper()
	var out []string
	for _, v := range schema.(map[string]any)["enum"].([]any) {
		out = append(out, v.(string))
	}
	return out
}

func TestReviewSchemaEnumsMatchDomain(t *testing.T) {
	var root map[string]any
	if err := json.Unmarshal(ReviewSchema().Schema, &root); err != nil {
		t.Fatal(err)
	}
	props := root["properties"].(map[string]any)
	item := func(k string) map[string]any {
		return props[k].(map[string]any)["items"].(map[string]any)["properties"].(map[string]any)
	}
	check := func(name string, got []string, all []string, valid func(string) bool) {
		if len(got) != len(all) {
			t.Errorf("%s: enum %v, want %v", name, got, all)
		}
		for _, g := range got {
			if !valid(g) {
				t.Errorf("%s: %q not valid in domain", name, g)
			}
		}
	}
	check("verdict", enumOf(t, props["verdict"]), []string{"pass", "needs_refine"}, func(s string) bool { return domain.Verdict(s).Valid() })
	check("severity", enumOf(t, item("continuity_alerts")["severity"]), []string{"high", "medium"}, func(s string) bool { return domain.AlertSeverity(s).Valid() })
	check("category", enumOf(t, item("style_critiques")["category"]), []string{"repetition", "passive", "pacing", "show_dont_tell", "dialogue"}, func(s string) bool { return domain.CritiqueCategory(s).Valid() })
}

const reviewGolden = `{
  "score": 6.5,
  "verdict": "needs_refine",
  "executive_summary": "Solid scene, weak ending.",
  "sub_scores": {"pacing": 7, "dialogue": 6, "consistency": 8, "show_dont_tell": 5},
  "continuity_alerts": [
    {"severity": "high", "bible_entry_id": "", "quote_excerpt": "blue eyes", "conflict_reason": "Eyes are green in the Bible."}
  ],
  "style_critiques": [
    {"category": "show_dont_tell", "quote_excerpt": "She was sad.", "suggestion": "Show the gesture."}
  ],
  "rewrite_instructions": ["Fix the eye colour."]
}`

func TestReviewGoldenIsValid(t *testing.T) {
	var r domain.ReviewReport
	dec := json.NewDecoder(strings.NewReader(reviewGolden))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&r); err != nil {
		t.Fatal(err)
	}
	if err := r.Validate(); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(r)
	var a, c any
	_ = json.Unmarshal(b, &a)
	_ = json.Unmarshal([]byte(reviewGolden), &c)
	if !reflect.DeepEqual(a, c) {
		t.Errorf("round trip differs:\n%s\n%s", b, reviewGolden)
	}
}
