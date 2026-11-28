---
title: Änderungsprotokoll
---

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
