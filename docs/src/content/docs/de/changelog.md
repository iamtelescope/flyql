---
title: Änderungsprotokoll
---

## 2026.12.30
Version: **3.0.0**

Parameter für Dashboards: ganze Listen, Namen in geschweiften Klammern, Vorlagen in Strings in Anführungszeichen, Spalten als Werte, ein Wert für „kein Filter“ und Parameter in Spaltenlisten. Der Editor vervollständigt und prüft die Namen. Einige Abfragen, die bisher akzeptiert wurden, sind jetzt Fehler; der wichtigste Fall ist ein Wort ohne Anführungszeichen, das keine Spalte ist. Siehe die Verhaltensänderungen weiter unten.

Neue Funktionen:

- **Datumsliterale ohne Anführungszeichen** (Python, JavaScript, Go): `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. Die Literalart ist `date`, und das Ergebnis ist dasselbe wie beim Text in Anführungszeichen. Bisher war ein solcher Wert eine Spaltenreferenz, und der Validator meldete einen Fehler. Der Editor und `highlight()` zeigen ein Datum mit der Klasse `flyql-date`, seine Farbe ist `--flyql-date-color`. Siehe [Datumsangaben](/de/syntax/dates/).
- **Ein Parameter als ganze Liste** (Python, JavaScript, Go): `status in $codes` und `status not in $codes`. Der Wert ist eine Liste, und das Ergebnis ist dasselbe wie bei einer literalen Liste. Siehe [Parameter](/de/syntax/parameters/#ganze-listen).
- **Geschweifte Klammern: `${name}`** ist dasselbe wie `$name`. Eine nicht geschlossene geschweifte Klammer ergibt den neuen errno 80, `unclosed parameter brace`.
- **Die Parameter einer Abfrage auflisten**: `parameters(node)` in Python und JavaScript, `Parameters(node)` in Go. Das Ergebnis enthält den Namen, die Stelle und die Range jeder Verwendung, zum Beispiel um für jeden Parameter ein Eingabefeld anzuzeigen.
- **Eine Option, die Werte akzeptiert, die die Abfrage nicht verwendet**: `allow_unused` in Python, `allowUnused` in JavaScript, `AllowUnused` in Go. Der Standard ist wie bisher ein Fehler. In Go stehen die Optionen in der neuen Funktion `BindParamsWithOptions`.
- **Vorlagen in Strings in Anführungszeichen** mit der Option `interpolate`: `host like '${env}-%'`. Der Wert wird für den Operator escapt, sodass er in einem regulären Ausdruck und in einem `like`-Muster immer Text ist. Ein Modifikator schreibt den Wert auf seine eigene Weise, zum Beispiel `${hosts:csv}`, nachdem der Host einen Modifikator namens `csv` registriert hat; `raw` ist der einzige eingebaute Modifikator. Standardmäßig bleibt ein String in Anführungszeichen Text. Siehe [String-Vorlagen](/de/syntax/parameters/#string-vorlagen).
- **`ColumnRef`**: ein Parameterwert, der der Name einer Spalte ist. `price > $limit` mit `ColumnRef("min_price")` vergleicht zwei Spalten. Ein String-Wert ist immer ein String.
- **`Unset`**: ein Parameterwert, der „kein Filter“ besagt. Die Bedingung wird entfernt, als hätte die Abfrage sie nicht, auch bei `!=`, `not in` und `not`. Siehe [Unset](/de/syntax/parameters/#unset).
- **Parameter in Spaltenlisten**: `tags|split($sep)`, `host as h|href($base)`. Das Columns-Paket hat eigene Funktionen `parameters` und `bindParams` (`bind_params`, `BindParams`) mit denselben Optionen. Die neuen errnos sind 20 und 21.
- **Validator-Diagnose `unknown_parameter`** (Python, JavaScript, Go), Schweregrad `warning`, für einen Parameter, den der Host nicht definiert. Die Prüfung läuft nur, wenn der Host `diagnose` die Liste der Namen übergibt: `parameters` in Python und JavaScript, `Parameters` in Go.
- **Editor**: Autovervollständigung der Parameternamen nach `$` und `${`, auch in Listen und in den Argumenten von Funktionen, Transformers und Renderers. Die neue Option `interpolate` ergänzt Autovervollständigung, Hervorhebung und Diagnosen von `${name}` in Strings in Anführungszeichen, und `modifiers` gibt die Namen nach `${name:` an. Die Vue- und React-Komponenten haben die Props `parameters`, `interpolate` und `modifiers`. `highlight()` und `tokenize()` akzeptieren ebenfalls `interpolate`.

Fehlerbehebungen:

- **`not (not a = 1)` wurde als `not a = 1` gelesen** (Python, JavaScript, Go), sodass der Filter die gegenteiligen Zeilen fand. Es ist jetzt dasselbe wie `a = 1`.
- **ClickHouse: Ein Zeitpunkt mit `Z` oder einem Offset führte zu einem Fehler der Datenbank** bei einer `DateTime`- oder `DateTime64`-Spalte, auch in Anführungszeichen. Die Generatoren schreiben jetzt `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`.
- **Ein Parameter im Argument eines Transformers wurde nicht gebunden** (Python, JavaScript, Go). `tags|split($sep)` trennte am Text `$sep`, und `bindParams` meldete den Fehler `unused parameter: sep`.
- **`diagnose` meldete `value_not_allowed` für einen Parameter** auf einer Spalte mit einer `values`-Allowlist.
- **Die Generatoren lehnten eine Liste, die nur Spaltenreferenzen enthält, ab**, wenn die Spalte keine Textspalte ist: `count in [status]` ergab einen Typkonflikt.
- **Go und JavaScript: Die Range eines Listenelements in Anführungszeichen enthielt die Anführungszeichen nicht.** Sie enthält sie jetzt, wie in Python.
- **Go akzeptierte `$00` als positionalen Parameter.** Das ist jetzt ein Fehler, wie in Python und JavaScript.
- **Ein Fehler in einem Schlüssel ging vor `)` verloren** (Python, JavaScript, Go): `(a||upper = 1)` wurde als Bedingung mit leerem Schlüssel gelesen. Das ist jetzt ein Fehler.
- **Der Matcher und `diagnose` prüften die `values`-Liste einer verschachtelten Spalte nicht** (Python, JavaScript, Go). `user.role = 'bad'` ist jetzt ein Fehler, wie in den SQL-Generatoren.
- **Der Matcher ergab ein falsches Ergebnis für eine Datumsspalte und eine Liste mit einer Spalte** (Python, JavaScript, Go): `day in [other_day]` fand gleiche Daten nicht, `not in` dagegen schon.
- **Go akzeptierte einen Positionsparameter mit einer sehr großen Nummer**, und Python gab bei Tausenden von Ziffern einen `ValueError`. Beide ergeben jetzt `unbound parameter: $1`, wie JavaScript.
- **Ein Pfad mit Tausenden von Segmenten brauchte quadratische Zeit** in den SQL-Generatoren und im Matcher auf der rechten Seite eines Vergleichs (Python, JavaScript, Go). Die Zeit ist jetzt linear.
- **Eine Kette von Casts erzeugte sehr großes SQL** (Python, JavaScript, Go). `a|float|float|float|float|float|float = 0` ergab 353 KB SQL für PostgreSQL. Eine Kette, in deren SQL die Spalte mehr als `100` Mal vorkommt, ist jetzt ein Fehler, ebenso Transformer, die in einer Anweisung mehr als `1000000` Zeichen SQL erzeugen.
- **Go: Ein Wert vom Typ `*big.Int` ergab einen Fehler in den SQL-Generatoren**, und ein null in einer Liste `[]*big.Int` beendete das Programm. Beides funktioniert jetzt.
- **Go: Der Speicherverbrauch der SQL-Generatoren wuchs quadratisch mit der Länge des Filters.** Er wächst jetzt linear.
- **Ein serialisiertes Schema verlor die Groß- und Kleinschreibung verschachtelter Spalten** (Python, JavaScript, Go): Aus `Name` wurde `name`.
- **Editor: Die Autovervollständigung nach `a = $` zeigte die Parameter nicht an, und `getQueryStatus()` meldete `a = $x` als unvollständig.**

Verhaltensänderungen:

- **Ein Wert ohne Anführungszeichen, der keine Spalte des Schemas ist, ergibt jetzt den Fehler `unknown column`** in den SQL-Generatoren und im Matcher mit einem Schema (Python, JavaScript, Go). Bisher wurde er ohne Warnung zu einem String: `level = error` war dasselbe wie `level = 'error'`. Dasselbe gilt für ein Muster ohne Anführungszeichen: `host like web%`. Setze einen solchen Wert in Anführungszeichen. Für einen Matcher ohne Schema ändert sich nichts.
- **In einem Matcher mit einem Schema ist eine Spalte auf der rechten Seite, die der Datensatz nicht hat, null**, und ein Vergleich damit ergibt keinen Treffer, wie in SQL. Bisher wurde der Name der Spalte als String verwendet. Ein `not` vor einem solchen Vergleich macht ihn wahr.
- **Ein `$` ohne Anführungszeichen im Argument eines Transformers oder Renderers beginnt einen Parameter.** `split($)` ist jetzt ein Fehler, und `split($x)` benötigt einen Wert. Setze den Text in Anführungszeichen: `split('$')`.
- **Vue- und React-Komponenten: Der Standard von `parameters` ist `null`, kein leeres Array.** Ein leeres Array bedeutet jetzt, dass kein Name bekannt ist, sodass jeder Parameter eine Warnung erhält.
- **Der Werttyp eines Datums ohne Anführungszeichen ist im AST jetzt `date`, nicht `column`.** Ein Programm, das den AST liest, muss diese neue Art kennen.
- **Der Name eines Parameters enthält nur ASCII-Buchstaben, ASCII-Ziffern und `_`**, jetzt auch in Python und Go. Bisher akzeptierten beide Buchstaben jeder Schrift, etwa `$имя`. Ein solcher Name ergibt jetzt den Fehler `invalid character in parameter name`, errno 5, wie in JavaScript.
- **Ein Bind hat Grenzen** (Python, JavaScript, Go): `100000` Elemente in Listenparametern und `10000000` Zeichen in den Strings der Werte. Ein Wert zählt bei jeder Verwendung in der Abfrage.
- **Spaltennamen im Schema unterscheiden jetzt Groß- und Kleinschreibung** (Python, JavaScript, Go), wie es in den SQL-Generatoren schon immer war. `Host` und `host` sind verschiedene Spalten, auch bei verschachtelten Spalten. Steht nur `host` im Schema, ergibt `Host = 'x'` jetzt `unknown column` in `diagnose` und im Editor. Zuvor wurden zwei Namen, die sich nur in der Schreibweise unterscheiden, zu einer Spalte, und die `values`-Liste einer davon konnte verloren gehen. Der Editor ignoriert die Schreibweise weiterhin beim Filtern der Vorschläge.
- **Ein Schlüssel oder eine Spalte kann höchstens 100 Transformer haben** (Python, JavaScript, Go). Mehr ergibt errno 81 in einem Filter und errno 22 in einer Spaltenliste. Ein Host kann das Limit beim Erstellen des Parsers ändern: die Option `max_transformers`, `maxTransformers`, `MaxTransformers`. Siehe [Parser-Limits](/de/advanced/errors/#parser-limits).
- **Go: Der Modulpfad lautet jetzt `github.com/iamtelescope/flyql/golang/v3`.** Go verlangt das Suffix `/v3` im Pfad eines Moduls der Version 3. Führe `go get github.com/iamtelescope/flyql/golang/v3` aus und ergänze `/v3` in jedem Import, zum Beispiel `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. Die Paketnamen und die API ändern sich nicht.

## 2026.12.28
Version: **2.3.0**

Typumwandlungen für Werte, die Text sind, ein Serializer für Spaltenausdrücke und weitere Prüfungen im Validator. Zwei Änderungen können für eine bestehende Abfrage eine neue Diagnose ergeben. Siehe die Verhaltensänderungen weiter unten.

Neue Funktionen:

- **Typumwandlungen `int` und `float`** (Python, JavaScript, Go), mit den Zweitnamen `toint` und `tofloat`. Eine Map-Spalte wie `Map(String, String)` enthält Text, sodass `log_attributes.status >= 500` Text mit einer Zahl verglich. Jetzt vergleicht `log_attributes.status|int >= 500` Zahlen. Ein Wert, der keine Zahl ist, ergibt null und bricht die Abfrage nicht ab. `int` rundet nicht: `500.5` ergibt null. `nan` und `inf` ergeben null. Ein Vergleich findet null nicht, auch nicht bei `!=` und `not in`, und `status|int = null` findet einen Wert, der fehlt oder keine Zahl ist. Die Regeln sind in ClickHouse, PostgreSQL, StarRocks und im In-Memory-Matcher dieselben. Siehe [Transformers](/de/syntax/transformers/#typumwandlungen).
- **Werttyp einer Map-Spalte und die Validator-Diagnose `number_for_text_value`** (Python, JavaScript, Go), Schweregrad `error`. Der Host kann den Typ der Werte einer `map`-Spalte setzen: `ValueType` in Go, `value_type` in Python, `valueType` in JavaScript. Wenn er `string` ist, meldet `diagnose` die Diagnose für eine Zahl gegen einen Wert der Map, und die Meldung nennt den Cast: `the values of 'attributes' are text; write attributes.status|int to compare as a number`. Wenn er nicht gesetzt ist, ändert sich nichts.
- **Validator-Diagnose `invalid_regex`** (Python, JavaScript, Go), Schweregrad `error`, für ein Muster von `~` oder `!~`, das sich nicht als regulärer RE2-Ausdruck kompilieren lässt. Go führt die Prüfung aus, sofern der Host nicht `SkipRegexCheck` setzt. Python führt sie aus, wenn das Extra `[re2]` installiert ist, sofern der Host nicht `check_regex=False` übergibt. JavaScript führt sie aus, wenn der Host `diagnose` die Option `regexEngine` übergibt.
- **Eine Option von `diagnose`, die `invalid_datetime_literal` zu einem Fehler macht**: `StrictDatetimeLiterals` in Go, `strict_datetime_literals` in Python, `strictDatetimeLiterals` in JavaScript. Der Standard ist wie bisher eine Warnung.
- **Spalten-Serializer** (Python, JavaScript, Go): `serialize(columns)` in Python und JavaScript, `columns.Serialize(cols)` in Go. Er ist die Umkehrung des Spaltenlisten-Parsers, für ein Programm, das einen Spaltenausdruck erzeugt oder ändert. Ein Namenssegment erhält Anführungszeichen, wenn es sie benötigt, und ein String-Argument wird in Anführungszeichen gesetzt.
- **Referenz für KI-Agenten**: Die Beispiele richten sich nach der Transformer-Registry des Hosts, sodass der Text keinen Transformer zeigt, den der Host nicht hat. Der Host kann eine zweite Registry für den Abschnitt über Spalten angeben.
- **Editor**: Ein Transformer kann ein Zweitname für einen anderen sein (`aliasOf` in JavaScript). Der Editor schlägt einen Zweitnamen nur vor, wenn der eingegebene Text nur zu diesem Namen passt.

Fehlerbehebungen:

- **Die Generatoren lehnten eine `in`-Liste für einen Schlüssel mit einem Transformer ab** (Python, JavaScript, Go), wenn der Typ der Werte nicht der Typ der Spalte war: `message|len in [1, 2]` war ein Fehler. Die Liste wird jetzt nur für einen Schlüssel ohne Transformer gegen die Spalte geprüft.

Verhaltensänderungen:

- **`diagnose` prüft jetzt ein String-Literal gegen den Ausgabetyp einer Transformer-Kette.** `message|len = 'abc'` ergibt `invalid_number_literal`; bisher wurde ein Schlüssel mit einem Transformer nicht geprüft.
- **`diagnose` kann `invalid_regex` für eine Abfrage melden, die bisher keine Diagnose ergab**, in Go standardmäßig und in Python, wenn `re2` installiert ist. Ein Host, der bei einer Diagnose mit dem Schweregrad `error` abbricht, stoppt eine solche Abfrage jetzt, bevor die Datenbank es tut.
- **Der Editor zeigt `int` und `float` für jeden Schlüssel an**, weil sie Eingaben jedes Typs akzeptieren.

## 2026.12.18
Version: **2.2.0**

Eine Korrektur für `ilike` in StarRocks, ein einziger Satz von `like`-Regeln in den In-Memory-Matchern und den SQL-Generatoren, ein öffentlicher `LIKE`-Matcher in JavaScript und eine neue Validator-Diagnose für einen String, der keine Zahl ist. Drei Änderungen können das Ergebnis einer bestehenden Abfrage oder von `diagnose` ändern. Siehe die Verhaltensänderungen weiter unten.

Neue Funktionen:

- **Validator-Diagnose `invalid_number_literal`** (Python, JavaScript, Go), Schweregrad `error`. `diagnose` meldet sie für ein String-Literal, das keine Zahl ist, wenn der Spaltentyp `int` oder `float` ist: `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. Eine Datenbank kann einen solchen Wert nicht in den Typ der Spalte konvertieren, sodass die Abfrage bisher in der Datenbank fehlschlug. Ein String, der eine Zahl ist, etwa `'5'` oder `'-1.5'`, ist gültig. Die Operatoren sind `=`, `!=`, `>`, `>=`, `<`, `<=`, `in` und `not in`. Ein Schlüssel mit einem Transformer wird nicht geprüft.
- **`compileLike(pattern, ignoreCase)` und `matchLike(compiled, value, maxSteps)`**, exportiert aus `flyql/matcher` (JavaScript). Ein Host kann ein `LIKE`-Muster ohne geparste Abfrage gegen einen String matchen, mit denselben Regeln und demselben Arbeitslimit wie der Matcher. Das akzeptiert auch ein Muster, das ein FlyQL-String nicht enthalten kann, etwa ein Muster, das mit einem Backslash endet.
- **Referenz für KI-Agenten: Der Parser-Fehler errno 2 der Spaltenliste** (`invalid character`, dort, wo ein Spaltenname beginnen muss) steht jetzt in der Fehlerliste, mit dem Hinweis, dass es `*` nicht gibt.

Fehlerbehebungen:

- **StarRocks: `ilike` ergab SQL, das StarRocks ablehnt** (Python, JavaScript, Go). Der Generator schrieb `ILIKE`, das StarRocks nicht hat: `level ilike 'err%'` schlug mit einem Syntaxfehler fehl. Der Generator schreibt jetzt `lower(level) LIKE lower('err%')`, dieselbe Form, die `not ilike` bereits hatte. Das gilt für eine einfache Spalte, einen JSON-Pfad, einen Map-Schlüssel, einen Array-Index, ein Struct-Feld und eine verschachtelte Spalte.
- **Die Matcher: `%` und `_` passten nicht auf einen Zeilenumbruch** (Python, JavaScript, Go). Für den Wert `two\nlines` war `message like '%line%'` in den Matchern false und in ClickHouse, PostgreSQL und StarRocks true. Die Wildcards passen jetzt auf alle Zeichen, wie in SQL. Eine Log-Nachricht mit mehr als einer Zeile, etwa ein Stack-Trace, ist der übliche Fall.
- **Python- und JavaScript-Matcher: Ein Backslash vor einem Zeichen, das nicht `%` oder `_` ist, wurde aus dem Muster entfernt.** `path like 'C:\dir%'` passte auf `C:dir` und nicht auf `C:\dir\file`. Ein solcher Backslash ist jetzt ein literaler Backslash, wie im Go-Matcher und in den SQL-Generatoren. `\%` und `\_` sind wie bisher ein literales `%` und `_`.

Verhaltensänderungen:

- **`like`, `not like`, `ilike` und `not ilike` können in den Matchern für einen Wert mit einem Zeilenumbruch ein anderes Ergebnis liefern**, weil `%` und `_` jetzt darauf passen. Das Ergebnis ist jetzt dasselbe wie das Ergebnis des generierten SQL.
- **In den Python- und JavaScript-Matchern benötigt ein Muster mit einem Backslash vor einem Zeichen, das nicht `%` oder `_` ist, diesen Backslash jetzt im Wert.**
- **`diagnose` kann einen Fehler für eine Abfrage melden, die bisher keine Diagnose ergab**: ein Vergleich einer `int`- oder `float`-Spalte mit einem String, der keine Zahl ist. Ein Host, der bei einer Diagnose mit dem Schweregrad `error` abbricht, stoppt eine solche Abfrage jetzt, bevor die Datenbank es tut.
- **Das StarRocks-SQL für `ilike` hat eine andere Form** (`lower(...) LIKE lower(...)`). Die Zeilen, die es auswählt, sind die Zeilen, die `ILIKE` auswählen sollte.

## 2026.12.06
Version: **2.1.0**

Eine Referenz für KI-Agenten, ein Schlüssel-Builder, Spaltennamen in Anführungszeichen in einer Spaltenliste, Fehler-Ranges für den Spaltenlisten-Parser und die Korrekturen aus einem Sicherheitsaudit der drei Implementierungen. Zwei Korrekturen führen Limits ein, die eine Abfrage ablehnen können, die bisher akzeptiert wurde: höchstens 512 Bedingungen in einer Abfrage und eine Dauer von höchstens 999,999,999 Sekunden. Siehe die Verhaltensänderungen weiter unten.

Sicherheitskorrekturen:

- **Go: Eine Abfrage, die mit `|` beginnt, beendete den Prozess.** `Parse("|n")`, `|n=1` und `|n in [1]` führten zu einer Panic und zu keinem Fehler. Ein Schlüssel ohne Namen vor einem Transformer ergibt jetzt in den drei Sprachen den Parser-Fehler `empty key` (errno 60), auch in Formen, die Python und JavaScript bisher akzeptierten, etwa `|n in [1]`.
- **SQL-Injection über ein `Duration`-Objekt** (Python, JavaScript). Ein Host, der eine `Duration` aus externen Daten erzeugte oder eine als Parameter band, konnte Text in das SQL-Intervall einschleusen: Der Wert `0 SECOND) OR TRUE --` veränderte den Filter in den drei Dialekten. Eine `Duration` akzeptiert jetzt nur eine Ganzzahl mit einem Betrag von höchstens 999,999,999 und eine der Einheiten `s`, `m`, `h`, `d`, `w`. Der Konstruktor, die Parameterbindung und die Generatoren führen diese Prüfung jeweils selbst durch, sodass ein verändertes Objekt nicht ins SQL gelangen kann. Go hat dieselbe Prüfung (`ValidateDuration`).
- **Python-Generatoren: Der Operator eines veränderten Baums gelangte ungeprüft ins SQL** (ClickHouse, StarRocks). Bei einem Vergleich mit `now()` oder `ago()` wurde der Operatortext vor seiner Validierung geschrieben, sodass ein Baum mit dem Operator `IS NOT NULL OR TRUE --` zu `ts IS NOT NULL OR TRUE -- now()` führte. Der Parser erzeugt keinen solchen Baum; ein Host, der einen Baum aus externen Daten aufbaut oder verändert, könnte es. Die drei Python-Generatoren validieren den Operator jetzt vor allen Zweigen, wie es JavaScript und Go bereits taten.
- **Eine lange flache Abfrage verbrauchte den gesamten Stack.** `n=1 or n=1 or ...` hat keine Klammern, sodass das Tiefenlimit nicht griff, ihr Baum hat aber eine Ebene für jede Bedingung. Bei 1,000 Bedingungen löste Python in der SQL-Generierung, in `diagnose`, in der Parameterbindung und im Matching einen `RecursionError` aus; JavaScript scheiterte bei mehr Bedingungen auf dieselbe Weise, und die SQL-Generierung in Go allozierte Speicher proportional zum Quadrat der Anzahl. Der Abfrage-Parser akzeptiert jetzt höchstens 512 Bedingungen in einer Abfrage (errno 79, `maximum number of conditions exceeded`). Siehe die Verhaltensänderungen weiter unten.
- **JavaScript-Editor: Ein Vorschlag konnte die Abfrage verändern.** Der Editor setzte den Namen eines erkannten Schlüssels oder einer Spalte unverändert in die Abfrage ein. Ein Name aus Daten wie `x="x" or active`, oder `x, name as stolen` im Spalten-Editor, wurde zu Abfragesyntax, wenn der Benutzer den Vorschlag übernahm. Der Editor setzt einen solchen Namen jetzt in Anführungszeichen. Das Label, das der Benutzer sieht, ändert sich nicht.
- **JavaScript: Namen von `Object.prototype` bestanden die Schemaprüfung und matchten Datensätze.** `diagnose` meldete für `constructor` oder für einen verschachtelten Namen wie `data.constructor` keinen Fehler `unknown column`, und `match('constructor', {})` sowie `match('data.constructor', {data: {}})` waren true. Das Schema und der Matcher lesen jetzt nur eigene Properties. Ein echtes Feld mit einem solchen Namen funktioniert wie bisher.
- **ClickHouse-Injection über einen `SELECT`-Alias** (Python, JavaScript, Go). Der Alias wurde in Backticks gesetzt, und nur ein enthaltener Backtick wurde verdoppelt. ClickHouse wertet in einem Backtick-Bezeichner auch ein Backslash-Escape aus, sodass ein Backslash vor dem schließenden Backtick den Bezeichner offen hielt und der Text danach zu SQL wurde: `` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` führte die Unterabfrage aus. Ein Backslash wird jetzt verdoppelt, in einem Alias und in einem Spaltennamen vom Host. Wenn nicht vertrauenswürdige Benutzer die Spaltenliste schreiben können und du ClickHouse-SQL generierst, führe ein Upgrade durch.

Neue Funktionen:

- **Referenz für KI-Agenten** (Python, JavaScript, Go). Ein kurzer Text, der die FlyQL-Syntax und die Fehlercodes beschreibt, erzeugt aus denselben Quellen wie die Parser, zur Verwendung in einem Prompt. Die Dokumentationsseite stellt ihn außerdem als `llms.txt` und `llms-full.txt` bereit.
- **Schlüssel-Builder: `format_key(segments)` und `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). Sie erzeugen den Text eines Schlüssels aus seinen Segmenten und ergänzen Anführungszeichen und Escapes nur dort, wo der Parser sie benötigt, sodass `parse_key(format_key(segments))` dieselben Segmente ergibt. Siehe [Einen Schlüssel aus Segmenten erzeugen](/de/syntax/nested-keys/#einen-schlüssel-aus-segmenten-erzeugen).
- **Segmente in Anführungszeichen in einer Spaltenliste** (Python, JavaScript, Go). Ein Spaltenname akzeptiert dieselben Anführungszeichen wie ein Schlüssel in einem Filter: `labels."my key"`, `data.'a.b'.c as x`. Ein nicht geschlossenes Anführungszeichen ergibt das neue errno 19, `invalid column name`.
- **Range am `ParserError` der Spaltenliste** (`range` in Python und JavaScript, `Range` in Go). Sie gibt die Position des Fehlers in Code-Points an, dieselbe Einheit wie bei der Range eines Parser-Fehlers einer Abfrage.
- **Segment-Ranges an einer geparsten Spalte** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). Die Validatoren verwenden sie, sodass eine Diagnose zu einem einzelnen Segment eines Spaltennamens auch dann auf dieses Segment zeigt, wenn der Name Anführungszeichen oder Nicht-ASCII-Zeichen enthält.
- **Go: `transformers.NewRegistry()`** liefert eine leere Registry, für einen Host, der keine Transformers oder nur seine eigenen zulässt. Eine Zero-Value-`Registry` kann jetzt sicher verwendet werden. Siehe [Benutzerdefinierte Transformers](/de/advanced/custom-transformers/#leere-registry).

Fehlerbehebungen:

- **Ein `|` in einem Schlüsselsegment in Anführungszeichen begann einen Transformer.** `'a|b' = 1` und `parse_key("'a|b'")` schlugen fehl. Das `|` ist jetzt Teil des Segments.
- **Ein Anführungszeichen nach einem escapten Backslash schloss einen Schlüssel in Anführungszeichen nicht.** `'a\\' = 1` schlug fehl, weil der Parser `\'` als escaptes Anführungszeichen las. Der JavaScript-Editor hatte denselben Fehler.
- **Der Standard-Alias in `SELECT` wurde an einem `|` in einem Segment in Anführungszeichen abgeschnitten** (ClickHouse, PostgreSQL, StarRocks), sodass `m.'a|b'` und `m.'a|c'` denselben Alias erhielten.
- **Die SQL-Generatoren akzeptierten Text, der keine Zahl ist, als Array-Index**, mit unterschiedlichen Ergebnissen in jeder Sprache. JavaScript las `tags.'1; DROP'` und `tags.1e3` als Index 1, und eine sehr lange Zahl ergab ungültiges SQL; Python akzeptierte `1_0` und Ziffern anderer Schriften; alle drei lasen `tags.-1` als negativen Index. Ein Array-Index besteht jetzt in den drei Sprachen aus 1 bis 9 ASCII-Ziffern, in `WHERE` und in `SELECT`. Jeder andere Text ist ein Fehler.
- **Die JavaScript-Generatoren lasen `constructor`, `toString` und andere Namen von `Object.prototype` als Spalten.** `SELECT` ergab SQL wie `Object`. Diese Namen ergeben jetzt `unknown column`, in `SELECT` und in einem Filter, wie in Python und Go.
- **PostgreSQL und StarRocks: Die Zeichen BEL und VT wurden in einem String-Wert verändert.** Die Generatoren schrieben sie als `\a` und `\v`. PostgreSQL hat keine solchen Escapes und liest die Buchstaben `a` und `v`. Die Zeichen gehen jetzt unverändert in das Literal ein, bei StarRocks auch der Seitenvorschub. `sql_string_literal` hat dieselbe Korrektur.
- **StarRocks: Ein `"` in einem Segment in Anführungszeichen eines JSON-String-Pfads veränderte den Pfad.** `js.'a"."b'` las den Schlüssel `a`, dann den Schlüssel `b`. Ein solches Segment ist jetzt ein Fehler, weil die quotierte Form eines StarRocks-JSON-Pfads kein Escape für ein doppeltes Anführungszeichen hat.
- **Python: Ein JSON-Schlüssel mit einem Zeilenumbruch am Ende bestand die Schlüsselprüfung** (ClickHouse, StarRocks). Er ist jetzt ein Fehler, wie in JavaScript und Go.
- **Go, PostgreSQL: `j.007` wurde als JSON-Index 7 gelesen.** Das ist jetzt ein Fehler, wie in JavaScript und Python: Ein JSON-Index hat keine führenden Nullen.
- **Die Truthy-Prüfung ignorierte den Typ, den ein Transformer zurückgibt** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). `name|len` ergab `length(name) != ''`, einen Vergleich einer Zahl mit einem String, und `message|split('.')` verglich ein Array mit `''`. Die Prüfung verwendet jetzt den Ausgabetyp des letzten Transformers: `!= 0` für eine Zahl, `IS NOT NULL` für ein Array. `not name|len` hat dieselbe Korrektur.
- **PostgreSQL: Ein Vergleich eines transformierten JSON-Werts verwendete den falschen Typ-Guard.** `data.x|len > 1` ergab `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`: Der Guard ergab sich aus der Zahl auf der rechten Seite, sodass die Bedingung für jeden String false war und `not (data.x|len > 1)` für jede Zeile true. Der Guard ergibt sich jetzt aus dem Eingabetyp des ersten Transformers (`'string'` für `len`), und der transformierte Wert hat keinen Cast.
- **Ein Vergleich eines verschachtelten Werts mit `null` ergab `= NULL`** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks), was für keine Zeile true ist. `data.x = null`, `tags.k != null` und dasselbe für einen Array-Index oder ein Struct-Feld ergeben jetzt eine Null-Prüfung, zum Beispiel `"data"->>'x' IS NULL` in PostgreSQL und `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` in ClickHouse. Wie in den Matchern ist `= null` true für einen Wert, der null ist, und für einen fehlenden Wert.
- **Die Matcher machten vor einem Transformer Text aus einem fehlenden Wert** (Python, JavaScript, Go). Für einen Datensatz ohne `field` war `field|upper = 'NONE'` in Python true und `field|upper = 'NULL'` in JavaScript, und `field|len` war truthy. Ein Transformer eines Werts, der null ist oder fehlt, ergibt jetzt null, wie in SQL: `field|len` ist false, und `field|upper = null` ist true. Ein benutzerdefinierter Transformer erhält keinen Null-Wert.
- **Go-Matcher: Ein Pfad in ein natives Array wurde als fehlender Wert gelesen.** Für den Datensatz `{"arr": ["public", "secret"]}` war `arr.0="public"` false und `not (arr.0="public")` true. Python, JavaScript und SQL lieferten das Gegenteil. Ein Array aus einem JSON-String funktionierte; ein natives `[]any` funktioniert jetzt ebenfalls.
- **Die Matcher akzeptierten Text, der keine Zahl ist, als Array-Index.** JavaScript las `arr.1junk` und `arr.1e0` als Index 1; Python akzeptierte ein Vorzeichen, Leerzeichen und `_`; Go akzeptierte ein Vorzeichen. Die Matcher verwenden jetzt die Regel der SQL-Generatoren: 1 bis 9 ASCII-Ziffern. Jeder andere Text wird als fehlender Wert gelesen.
- **Eine sehr große Dauer ergab ein falsches Intervall.** In Go lief `ago(2635249153387078803w)` bei der Umrechnung in Sekunden über und ergab eine andere Zahl. Python und JavaScript schrieben die Zahl ins SQL, und die Datenbank meldete einen Fehler. Eine Zahl über 999,999,999 in einer Dauer ist jetzt in den drei Sprachen der Parser-Fehler `invalid duration value` (errno 73). Eine Dauer von insgesamt mehr als 999,999,999 Sekunden, etwa `ago(999999999w)`, ist ebenfalls ein Parser-Fehler (errno 73): PostgreSQL meldete dafür einen Bereichsfehler.
- **JavaScript-Editor: Ein Fehlschlag der Schemaprüfung wurde als „keine Probleme“ angezeigt.** Der Editor fing die Exception ab und zeigte keine Diagnosen an. Er zeigt jetzt eine Fehlerdiagnose mit dem Code `invalid_ast`.

Verhaltensänderungen:

- **Eine Abfrage kann höchstens 512 Bedingungen haben.** Eine Abfrage mit mehr Bedingungen ergibt errno 79. Ein Host kann das Limit an einer `Parser`-Instanz ändern (`max_conditions`, `maxConditions`, `MaxConditions`); Null oder weniger hebt es auf. Verwende für viele Werte eines Schlüssels eine Liste (`id in [1, 2, 3]`), die eine einzige Bedingung ist. Siehe [Parser-Limits](/de/advanced/errors/#parser-limits).
- **Eine Dauer kann höchstens 999,999,999 Sekunden betragen** (ungefähr 31 Jahre), insgesamt für einen `ago()`-Aufruf. Auch die Zahl jeder Einheit kann höchstens 999,999,999 sein. `Duration` in Python und JavaScript löst einen Fehler aus bei einem Wert, der keine Ganzzahl ist, bei einem größeren Wert und bei einer unbekannten Einheit.
- **Ein Schlüssel ohne Namen ist ein Parser-Fehler**: `|upper = 1`, `|n in [1]`.
- **Die Positionen des Spaltenlisten-Parsers in JavaScript** sind jetzt Code-Point-Offsets, dieselbe Einheit wie in Python und Go. Für Eingaben ohne Zeichen außerhalb der Basic Multilingual Plane, etwa ein Emoji, ändert sich nichts.
- **Der `name` einer geparsten Spalte ist der Quelltext.** Bei einem Namen mit Anführungszeichen oder Escapes behält er diese (`labels."my key"`); die `segments` enthalten die dekodierten Werte. Namen ohne Anführungszeichen ändern sich nicht.

## 2026.11.27
Version: **2.0.0**

Sechs Sicherheitskorrekturen aus einem Review der drei Implementierungen, verschachtelte Spalten in den SQL-Generatoren, Namen ohne Anführungszeichen mit Buchstaben jeder Schrift in jeder Sprache und Unicode-Korrekturen in den Go-Parsern. Dies ist eine Major-Version: Zwei Änderungen im JavaScript-Matcher können bestehenden Code brechen, und das Go-Modul hat einen neuen Importpfad. Siehe die Verhaltensänderungen weiter unten.

Sicherheitskorrekturen:

- **PostgreSQL-Injection über das Trennzeichen von `split()`** (Python, JavaScript, Go). Das Trennzeichen wurde mit `\'` innerhalb eines einfachen `'...'`-Literals escaped. PostgreSQL wertet ein Backslash-Escape nur in einem `E'...'`-Literal aus, sodass das Anführungszeichen den String schloss und der Rest des Trennzeichens zu SQL wurde: `message|split("'))) OR TRUE --") has "x"` hebelte die Bedingungen rund um den Filter aus. Das Trennzeichen läuft jetzt durch einen einzigen dialektabhängigen Encoder, der für PostgreSQL `E'...'` erzeugt, wenn der Wert ein Escape benötigt. Klammern um das generierte Fragment verhinderten das nicht.
- **StarRocks-Injection über ein Struct-Pfadsegment in Anführungszeichen** (Python, JavaScript, Go). Die Felder eines `STRUCT`-Pfads wurden ohne Escaping innerhalb von Backticks zusammengefügt, sodass ein Backtick in einem Segment in Anführungszeichen den Bezeichner schloss: `` profile."role` = 0) OR TRUE -- " = 0 ``. Jedes Feld wird jetzt einzeln quotiert und ein enthaltener Backtick verdoppelt, in allen Operatoren und in `SELECT`.
- **`LIKE` / `ILIKE` in JavaScript konnte die Event-Loop blockieren.** Der Matcher kompilierte das Muster zu einem `RegExp`, und ein Muster mit vielen `%`-Wildcards führte bei einem Wert von 41 Zeichen zu unbegrenztem Backtracking. `LIKE` hat jetzt einen eigenen Matcher ohne Backtracking. Er teilt das Muster an jedem `%` und sucht die Teile von links nach rechts, sodass der Aufwand linear in der Länge des Werts plus der Länge des Musters ist: Ein Muster von 100 KB gegen einen Wert von 100 KB benötigt wenige Millisekunden. Eine Art von Muster kann mehr Aufwand erfordern, und ein neues Arbeitslimit stoppt sie, siehe `maxLikeSteps` weiter unten. Die Ergebnisse sind dieselben wie zuvor, einschließlich der Regeln zur Groß-/Kleinschreibung von `ILIKE`.
- **Der Go-Parser kopierte das Token für jedes Zeichen.** Ein langes Literal, ein langer Schlüssel, Listenwert, Parametername oder ein langes Transformer-Argument ließ den Parser Speicher proportional zum Quadrat der Länge allozieren (874 MB für ein Literal von 40,000 Bytes). Der Parser sammelt jedes Token jetzt in einem Puffer; dasselbe Literal alloziert 12 MB. Der Spaltenlisten-Parser in Go hatte denselben Fehler bei einem Spaltennamen, einem Alias, dem Namen eines Transformers oder Renderers und deren Argumenten (822 MB für einen Alias von 40,000 Bytes) und wurde auf dieselbe Weise korrigiert.
- **Die Python-Parser leisteten bei einem langen Token quadratischen Aufwand.** Der Abfrage-Parser, der Schlüssel-Parser und der Spaltenlisten-Parser hängten jedes Zeichen an ein String-Attribut an, und CPython kopiert jedes Mal den gesamten String. Das Parsen eines Werts von 400,000 Zeichen dauerte 4.4 Sekunden, das eines Werts von 1.6 MB mehr als eine Minute. Die Parser sammeln jedes Token jetzt in einer Liste; der Wert von 400,000 Zeichen benötigt 0.35 Sekunden.
- **Regex (`~`, `!~`) in JavaScript konnte die Event-Loop blockieren.** Der Matcher verwendete das eingebaute `RegExp`, das mit Backtracking arbeitet: Ein Muster wie `(a+)+$` kam bei einem Wert von 41 Zeichen nicht zum Ende. Der Matcher hat jetzt keine Standard-Regex-Engine mehr. Der Host wählt eine mit der neuen Option `regexEngine` aus, und es gibt keinen stillen Fallback auf `RegExp`. Siehe die Verhaltensänderungen weiter unten.

Wenn nicht vertrauenswürdige Benutzer Abfragen schreiben können, führe ein Upgrade durch, wenn du PostgreSQL-SQL generierst und der Transformer `split` verfügbar ist, wenn du StarRocks-SQL für ein Schema mit `STRUCT`-Spalten generierst, wenn du den JavaScript-Matcher verwendest oder wenn du Abfragen oder Spaltenlisten in Go oder Python parst und ihre Länge nicht begrenzt.

Neue Funktionen:

- **Verschachtelte Spalten in den SQL-Generatoren** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). Eine Generator-Spalte kann Kinder haben, jedes mit eigenem Typ, eigenem SQL-Ausdruck und eigenen zulässigen Werten. Ein Schlüssel wie `subject.kind` wird dann zum Kind `kind` der Spalte `subject` aufgelöst, in `WHERE`, in `SELECT` und in einer Spaltenreferenz auf der Wertseite. Zuvor fand ein Generator eine Spalte nur anhand des ersten Schlüsselsegments und las alle weiteren Segmente als Pfad innerhalb dieser Spalte. Die Schema-Brücke überträgt die Kinder an den Validator und den Editor. Flache Spalten verhalten sich wie bisher. Siehe [Verschachtelte Spalten](/de/sql/#verschachtelte-spalten).
- **`to_flyql_schema(columns)`** in den drei Python-Dialektpaketen (`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`). Die Dokumentation nannte diese Funktion, aber Python hatte sie nicht; Go und JavaScript hatten sie.
- **Namen ohne Anführungszeichen mit Buchstaben und Ziffern jeder Schrift, in jeder Sprache.** Python und Go akzeptierten `имя = 'алиса'` bereits; JavaScript akzeptierte nur ASCII, sodass der Editor eine Abfrage als Fehler markierte, die das Backend ausführte. Der Abfrage-Parser, der Spaltenlisten-Parser, der Validator und der Editor in JavaScript verwenden jetzt dieselbe Regel: ein Buchstabe oder eine Dezimalziffer jeder Schrift, dazu `_`, `-`, `:`, `/`, `@`. Andere Zeichen erfordern wie bisher Anführungszeichen. Siehe [Zeichen in Schlüsselnamen](/de/syntax/nested-keys/#zeichen-in-schlüsselnamen).
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go), exportiert aus dem Paket der Transformers. Ein benutzerdefinierter Transformer muss die Funktion für jedes String-Argument verwenden, das er in SQL einsetzt. Siehe [Benutzerdefinierte Transformers](/de/advanced/custom-transformers/#sicherheit).
- **`quoteIdentifier(name)`** wird aus `flyql/generators/starrocks` exportiert (JavaScript).
- **Option `regexEngine` von `match()` und `Evaluator`** (JavaScript). Sie akzeptiert eine RE2-Implementierung wie `RE2JS` aus dem Paket `re2js` (empfohlen: lineare Zeit und derselbe Regex-Dialekt wie bei den Python- und Go-Matchern), eine Factory-Funktion oder `'native'`. FlyQL hat keine Abhängigkeit von einem RE2-Paket. Siehe [JavaScript-Regex-Engine](/de/syntax/pattern-matching/#javascript-regex-engine).
- **Option `maxLikeSteps` von `match()` und `Evaluator`** (JavaScript) und die exportierte Konstante `DEFAULT_MAX_LIKE_STEPS` (10,000,000). Sie ist das Arbeitslimit für einen einzelnen `like`- / `ilike`-Vergleich. Null oder weniger hebt das Limit auf. Siehe [JavaScript-LIKE-Arbeitslimit](/de/syntax/pattern-matching/#javascript-like-arbeitslimit).

Fehlerbehebungen:

- **Go verstümmelte Nicht-ASCII-Zeichen in Schlüsseln.** Der Schlüssel-Parser machte aus jedem Byte eines Mehrbyte-Zeichens ein eigenes Zeichen, sodass `msg."é"` das Segment `Ã©` ergab. Betroffen sind Schlüsselsegmente, escapte Zeichen und Transformer-Argumente. Der Spaltenlisten-Parser in Go hatte denselben Fehler bei Aliassen und Transformer-Argumenten (`message as имя` ergab `ÐÐÑ`) und lehnte einige Nicht-ASCII-Spaltennamen ab.
- **Ranges innerhalb eines Schlüssels mit Nicht-ASCII-Zeichen.** In Go waren die Ranges von Schlüsselsegmenten und Transformers nach einem Nicht-ASCII-Zeichen Byte-Offsets, die zu einem Code-Point-Offset addiert wurden, sodass eine Diagnose zu weit nach rechts zeigte. JavaScript hatte denselben Fehler bei Zeichen außerhalb der Basic Multilingual Plane, etwa einem Emoji. Alle Ranges sind jetzt Code-Point-Offsets.
- **Der ClickHouse-Generator in Python und Go ließ einen Nicht-ASCII-Spaltennamen unquotiert**, was ClickHouse ablehnt. Der Name wird jetzt in Backticks gesetzt, wie es der JavaScript-Generator bereits tat.
- **Die Validatoren meldeten `invalid_column_value` für eine Nicht-ASCII-Spaltenreferenz** auf der Wertseite, etwa `name = имя`. Die Prüfung akzeptiert jetzt dieselben Buchstaben wie der Parser.
- **Python löste bei einer sehr langen Zahl `ValueError` aus.** Ein Positionsparameter wie `$1` oder eine Dauer wie `ago(1h)` mit mehr als 4,300 Ziffern ließ `parse()` den `ValueError` des CPython-Limits für die Integer-Konvertierung auslösen, der kein FlyQL-Fehler ist. Ein langer Parameterindex wird jetzt geparst, und eine lange Zahl in einer Dauer ergibt den Parser-Fehler `invalid duration value`.
- **JavaScript-Editor:** Ein teilweise getipptes Kind einer Spalte mit Nicht-ASCII-Namen (`данные.го`) wird während der Eingabe nicht mehr als unbekannte Spalte markiert.

Verhaltensänderungen:

- **Go: Der Modulpfad lautet jetzt `github.com/iamtelescope/flyql/golang/v2`.** Go verlangt das Suffix `/v2` im Pfad eines Moduls der Version 2. Führe `go get github.com/iamtelescope/flyql/golang/v2` aus und ergänze `/v2` in jedem Import, zum Beispiel `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. Die Paketnamen und die API ändern sich nicht.
- **JavaScript-Matcher: `~` und `!~` benötigen `regexEngine`.** Ohne die Option werfen sie einen `FlyqlError` mit dem neuen Code `regex_engine_missing`. Um das bisherige Verhalten beizubehalten, übergib `{ regexEngine: 'native' }`. Um bei Mustern von Benutzern sicher zu sein, übergib eine RE2-Engine; RE2 lehnt ein Muster mit einer Rückwärtsreferenz oder einem Lookahead ab, wie es auch Python und Go tun. Alle anderen Operatoren, einschließlich `like` und `ilike`, sind nicht betroffen.
- **JavaScript-Matcher: `like` und `ilike` haben ein Arbeitslimit.** Ein Musterteil, der zwischen zwei `%` literalen Text und `_` mischt, etwa `%a_b%`, kann mehr als linearen Aufwand erfordern, wenn sein Text im Wert viele Male vorkommt. Nach 10,000,000 Zeichenvergleichen in einer solchen Suche wirft der Matcher einen `FlyqlError` mit dem neuen Code `like_work_limit_exceeded`. Übliche Muster und Werte kommen nicht in die Nähe des Limits, und ein Muster ohne einen solchen Teil wird nie begrenzt. Um das Limit aufzuheben, übergib `{ maxLikeSteps: 0 }`.
- **Die Positionen des Spaltenlisten-Parsers in Go** sind jetzt Code-Point-Offsets, dieselbe Einheit wie beim Abfrage-Parser. Für ASCII-Eingaben ändert sich nichts. Bei Nicht-ASCII-Eingaben ändern sich die Fehlerpositionen und die Ranges, die bisher Byte-Offsets waren.
- **Go und Python:** Der Parser behält höchstens 64 Zeichen eines Schlüssel-Wert-Operators. Eine längere Folge von Operatorzeichen war schon immer ein Fehler; die Meldung `unknown operator` zeigt jetzt die ersten 64 Zeichen.
- **Das generierte SQL für die behobenen Fälle** ändert sich: ein `split`-Trennzeichen mit einem Anführungszeichen oder einem Backslash unter PostgreSQL, ein Struct-Feldname mit einem Backtick unter StarRocks und ein Nicht-ASCII-Spaltenname unter ClickHouse in Python und Go.

Dokumentation:

- [Benutzerdefinierte Transformers](/de/advanced/custom-transformers/#sicherheit) behauptete, die SQL-Methode eines Transformers erhalte niemals Benutzereingaben. Das war falsch: Ihre Argumente stammen aus dem Abfragetext. Der Abschnitt beschreibt jetzt, wie sie zu kodieren sind.
- Neue Abschnitte: [Zeichen in Schlüsselnamen](/de/syntax/nested-keys/#zeichen-in-schlüsselnamen), Struct-Spalten in [StarRocks](/de/sql/starrocks/#struct-spalten) und die Quotierung von Bezeichnern in [ClickHouse](/de/sql/clickhouse/).
- [Musterabgleich](/de/syntax/pattern-matching/) und die Sicherheitsrichtlinie beschreiben den `LIKE`-Matcher in JavaScript, sein Arbeitslimit und die Option für die Regex-Engine.
- Korrekturen an Stellen, an denen die Dokumentation nicht mit dem Code übereinstimmte. [Benutzerdefinierte Transformers](/de/advanced/custom-transformers/) verwendete einen `TransformerType`, den es nicht gibt: Der Typ ist `Type`, ein Transformer hat ein Element `description`, und das Go-Beispiel kompiliert jetzt. [Spaltentypen](/de/advanced/column-types/) führt 13 Werte auf, darunter `DateTime`. Der Standardwert von `debounceMs` im Editor ist 150 ms. Das Listenbeispiel in [AST](/de/advanced/ast/) zeigt `valuesTypes`.

## 2026.08.25
Version: **1.4.0**

Kontrolle darüber, wo das Vorschlags-Panel auf der Seite landet — für Editoren, die in einem Overlay des Hosts stecken.

Neue Funktionen:

- **`--flyql-panel-z-index`** (Standard `100`). Die Stapelposition des Panels war ein fester Wert, sodass ein Host mit höher liegendem Overlay die Kollision nur über eine eigene Regel auf `.flyql-panel` beheben konnte. Drawer und Modals liegen üblicherweise deutlich über 100 und verdeckten das Panel vollständig, während der Editor weiterarbeitete — die Abfrage wurde weiterhin geparst, Vorschläge wurden weiterhin berechnet, aber nichts war sichtbar.
- **`panelContainer`-Prop an `FlyqlEditor` und `FlyqlColumns`** (Standard `body`), in beiden Paketen. Nimmt einen Selektor oder ein Element; das Panel wird dorthin statt nach `document.body` portiert und erbt dessen Stapelkontext, es ist also keine z-index-Arithmetik nötig. Ein nicht auflösbares Ziel fällt auf `body` zurück, und das Ziel wird bei jedem Öffnen des Panels neu aufgelöst — ein Overlay des Hosts, das nach dem Editor gemountet wird, wird also trotzdem berücksichtigt.
- **`data-flyql-panel`-Attribut** am portierten Knoten, damit Hosts, die ein Overlay bei einem `mousedown` außerhalb schließen, das Panel erkennen, ohne von einem internen Klassennamen abzuhängen. Mit gesetztem `panelContainer` ist das Panel ohnehin ein Nachfahre des Overlays und braucht die Prüfung gar nicht.

Für bestehende Benutzer ändert sich nichts: Das Panel wird weiterhin nach `document.body` portiert und liegt weiterhin bei 100.

## 2026.08.25
Version: **1.3.0**

Hooks, um die Editoren in das Designsystem eines Hosts einzubetten: ein einzeiliger Modus, ein Löschen-Button und die bisher fest kodierten Box-Maße.

Neue Funktionen:

- **`multiline`-Prop an `FlyqlEditor` und `FlyqlColumns`** (Standard `true`), in beiden Paketen. Mit `false` bleibt das Feld einzeilig: Shift+Enter fügt keinen Umbruch mehr ein, Zeilenumbrüche aus Einfügen, Drop oder IME werden zu Leerzeichen, und lange Abfragen scrollen seitwärts statt umzubrechen.
- **`hasClear`- und `clearButtonLabel`-Props** (Standard `false` bzw. `'Clear'`). Ein Löschen-Button am rechten Rand, der nur erscheint, wenn das Feld einen Wert hat. Ein Klick leert das Feld über den normalen Wertpfad — das Vorschlags-Panel schließt sich und die Diagnosen verschwinden genau wie beim manuellen Löschen — und gibt der Eingabe den Fokus zurück.
- **Neue Theme-Variablen** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight` und `--flyql-border-hover` für Eckenradius, vertikalen Innenabstand, Label-Schriftstärke und Hover-Rahmen. Alle haben standardmäßig die bisherigen Werte, es ändert sich also nichts, bis ein Host sie setzt. Siehe [Theming](/de/editor/theming/).

Fehlerbehebungen:

- **Der linke Abstand scrollt nicht mehr weg.** Er lag im `padding-inline-start` der Eingabe, und Padding an einer horizontal scrollbaren Box existiert nur bei Scroll-Position 0 — eine gescrollte Abfrage lief unter das Label. Beide horizontalen Abstände sitzen jetzt auf `.flyql-<root>__container`, das nicht scrollt.
- **Die Highlight-Ebene hinkt dem Cursor bei vollem Scroll nicht mehr hinterher.** Ein `width: 100%` überschrieb ihren `right`-Offset — bei absolut positionierten Boxen gewinnt `width` gegen `right` —, wodurch die beiden Textebenen unterschiedliche Scrollweiten hatten.
- **`Home` und `End` bewegen die Ansicht, nicht nur den Cursor.** Beide setzen die Auswahl nach `preventDefault()`, was das browsereigene Scrollen zum Cursor unterdrückt; bei einer scrollenden Abfrage verschwand der Cursor aus dem Bild und der Tastendruck wirkte folgenlos.

Dokumentation:

- Das `submit`-Event und die Tastaturtabelle nannten Shift+Enter; die Komponenten senden es seit jeher bei Ctrl/Cmd+Enter. In allen 11 Sprachversionen korrigiert; das tatsächliche Verhalten von Shift+Enter ist daneben dokumentiert.

Hosts, die das Padding von `.flyql-<root>__input` direkt überschreiben, sollten es erneut prüfen: Das gerenderte Ergebnis bleibt gleich, der horizontale Innenabstand liegt jetzt aber am Container.

## 2026.08.23
Version: **1.2.0**

Die Editor-Komponenten haben neben dem vorhandenen Icon ein Text-Label im Bereich links im Feld erhalten. Siehe [Editor-Komponente](/de/editor/#label-und-icon).

Neue Funktionen:

- **`label`-Prop an `FlyqlEditor` und `FlyqlColumns`**, sowohl im Vue- als auch im React-Paket. Das Label wird im Feld vor dem Abfragetext gerendert; ein zu langes Label wird bei der halben Feldbreite mit Auslassungspunkten gekürzt, statt die Eingabe zu verkleinern. Ein Klick darauf fokussiert die Eingabe, und ein Text-Label wird zum zugänglichen Namen der Eingabe. Vue bietet zusätzlich einen `label`-Slot für reichhaltigere Inhalte.
- **`icon` ist in Vue jetzt ein Prop** und nicht mehr nur ein Slot. Es akzeptiert einen String (als Text gerendert), eine Komponente oder `false`, um das eingebaute Glyph zu entfernen; der `icon`-Slot hat weiterhin Vorrang vor dem Prop. In React akzeptiert das vorhandene `icon`-Render-Prop nun ebenfalls `false`.

Verhaltensänderungen:

- **Icon und Label teilen sich ein neues Flex-Präfix-Element.** `.flyql-<root>__icon` ist nicht mehr absolut positioniert, sondern liegt in `.flyql-<root>__prefix`, und das linke Padding der Eingabe reserviert keinen Platz mehr dafür. Stylesheets, die das Icon selbst positioniert haben, müssen angepasst werden; Overrides, die nur `--flyql-*`-Variablen umbelegen, sind nicht betroffen.
- **`--flyql-code-font-family` verwendet jetzt einen echten Font-Stack** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — statt des bloßen `monospace`, das in jedem Browser zu einer anderen Schrift aufgelöst wurde (Menlo in Chrome unter macOS, Courier in Safari) und damit die Metriken änderte, an denen sich Icon und Label ausrichten. Setze die Variable explizit, um das alte Verhalten beizubehalten.
- **Das eingebaute Lupen-Glyph wurde um eine viewBox-Einheit nach unten verschoben**, sodass sein Ring — und nicht Ring plus Griff — auf dem Text zentriert ist.

Neue Theme-Variablen — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset` und `--flyql-label-offset` — steuern Label-Farbe, Zeilenbox der Eingabe, den Abstand zwischen Icon, Label und Text sowie die beiden optischen Korrekturen. Siehe [Theming](/de/editor/theming/).

## 2026.08.14
Version: **1.1.1**

Fehlerbehebungen:

- **Boolesche Vergleiche auf JSON-Pfaden im PostgreSQL-Generator.** Ein alleinstehendes boolesches Literal auf einem JSON-Pfad (`jsonb_column.enabled = true`) fiel auf den Standard-Textvergleich zurück und erzeugte ungültiges SQL (`text = boolean`), während ein in Anführungszeichen gesetztes Boolean (`= 'true'`) durch `jsonb_typeof = 'string'` abgesichert war und bei JSON-Booleans stillschweigend keine Treffer lieferte. Alleinstehende Booleans erzeugen jetzt eine `jsonb_typeof(...) = 'boolean'`-Absicherung mit einem `::boolean`-Cast, analog zur Behandlung von Zahlen, in Go, Python und JavaScript.

## 2026.08.12
Version: **1.1.0**

Die `values`-Allowlist auf Spalten wird jetzt konsistent durchgesetzt — und nur dort, wo es sinnvoll ist — über die SQL-Generatoren, den In-Memory-Matcher und den Validator hinweg. Siehe [Werte-Allowlist](/de/syntax/values/#werte-allowlist) für die vollständige Semantik.

Verhaltensänderungen:

- **`in`- / `not in`-Listen werden gegen die Allowlist validiert.** Jedes Listenelement auf einer Spalte mit Allowlist wird während der SQL-Generierung geprüft; ein Element außerhalb der Allowlist schlägt jetzt mit `unknown value` fehl, statt stillschweigend null Zeilen zu matchen. Null-Elemente und Spaltenreferenzen sind ausgenommen. Abfragen, die zuvor SQL mit vertippten Listenelementen erzeugten, werden jetzt abgelehnt.
- **Der In-Memory-Matcher setzt die Allowlist durch.** Bei der Auswertung mit einem Schema, dessen Spalten `values` deklarieren, löst ein `=`- / `!=`-Wert oder ein `in`-Listenelement außerhalb der Allowlist `unknown value` aus (zuvor wurde stillschweigend ausgewertet — im paritätsbrechenden Gegensatz zu den Generatoren). Die schemalose Auswertung ist unverändert.
- **Neue Validator-Diagnose `value_not_allowed`.** `diagnose()` gibt jetzt einen positionierten Fehler aus, wenn ein Gleichheitswert oder ein In-Listen-Element außerhalb der Allowlist der Spalte liegt. Die Dialekt-zu-Core-Schema-Brücken (`ToFlyQLSchema` / `toFlyQLSchema`) übertragen jetzt `values`, sodass überbrückte Schemas an der Diagnose teilnehmen.

Um die Durchsetzung für eine Spalte zu deaktivieren, entferne ihre `values`-Liste aus dem Schema.

Fehlerbehebungen:

- **`= null` funktioniert auf Spalten mit Allowlist.** Null ist ein Präsenzprädikat, kein Domänenwert: `col = null` / `col != null` auf einer Spalte mit `values`-Allowlist erzeugen jetzt `IS NULL` / `IS NOT NULL`, statt mit `unknown value` fehlzuschlagen.
- **Muster werden nicht mehr gegen die Allowlist geprüft.** `like`- / `ilike`- / `~`- / `!~`-Muster auf Spalten mit Allowlist werden normal generiert; zuvor wurde jedes Muster abgelehnt, das nicht wörtlich in der Allowlist enthalten war, wodurch ein Musterabgleich auf solchen Spalten unmöglich war.
- **Der Go-PostgreSQL-Generator löst Spaltenreferenzen auf der rechten Seite vor der Allowlist-Prüfung auf.** `col = other_column` auf einer Spalte mit Allowlist erzeugt jetzt auf allen Generatoren einen Spalte-zu-Spalte-Vergleich; zuvor lehnte der Go-PostgreSQL-Generator dies mit `unknown value` ab, während ClickHouse und StarRocks es akzeptierten.

Dokumentation:

- Neuer Abschnitt [Werte-Allowlist](/de/syntax/values/#werte-allowlist) und eine Anmerkung [NOT IN und SQL NULL](/de/syntax/lists/#not-in-und-sql-null) zur dreiwertigen Logik, in allen 11 Sprachversionen.

## 2026.07.21
Version: **1.0.2**

Fehlerbehebungen:

- **Konsistente Zeichen-Offsets für Nicht-ASCII-Eingaben.** Der Parser durchläuft die Eingabe jetzt in allen drei Sprachen nach Unicode-Code-Points (Go scannt als `[]rune`, JavaScript als `Array.from(text)`), sodass `Range`-Offsets unabhängig von Byte- oder UTF-16-Breite um einen Schritt pro Zeichen voranschreiten. Zuvor brachten kyrillische und andere Multibyte-/Astral-Zeichen die Offsets zwischen den Go-, JavaScript- und Python-Ports auseinander.
- **Code-Point-Token-Offsets in `tokenize()`.** `tokenize()` meldet `start`/`end` jetzt in jeder Sprache als Unicode-Code-Point-Offsets, identisch über Python, Go und JavaScript für alle Eingaben. Zuvor gab Go Token-Spannen in Byte-Breite aus und JavaScript UTF-16-Code-Unit-Spannen für Nicht-ASCII-Zeichen (und Astral-Zeichen), was die lückenlose Offset-Invariante brach.
- **Gültiges PostgreSQL-String-Escaping.** Der PostgreSQL-Generator gibt jetzt Escape-String-Literale (`E'...'`) für Werte aus, die Backslash-Escapes wie Anführungszeichen oder Zeilenumbrüche enthalten. Ein einfaches `'...'`-Literal behandelt Backslashes unter `standard_conforming_strings` (dem Standard) wörtlich, was ungültiges SQL erzeugen konnte; Werte, die kein Escaping benötigen, werden weiterhin als einfaches `'...'` gerendert.

## 2026.05.08
Version: **1.0.0**

Erste öffentliche Veröffentlichung.
