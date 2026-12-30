---
title: 変更履歴
---

## 2026.12.30
バージョン: **3.0.0**

ダッシュボード向けのパラメータ機能です。リスト全体、波括弧付きの名前、クォートで囲んだ文字列内のテンプレート、値としてのカラム、「フィルタなし」を表す値、カラムリスト内のパラメータを含みます。エディタは名前を補完し、チェックします。以前は受け入れられていた一部のクエリがエラーになりました。最も重要なのは、カラムではないクォートなしの単語です。下記の「動作の変更」を参照してください。

新機能:

- **クォートなしの日付リテラル**（Python、JavaScript、Go）: `day > 2026-01-31`、`ts >= 2026-01-31T10:20:30Z`。リテラルの種類は `date` で、結果はクォートで囲んだテキストと同じです。以前、このような値はカラム参照で、バリデータはエラーを出していました。エディタと `highlight()` は日付をクラス `flyql-date` で表示し、その色は `--flyql-date-color` です。[日付](/ja/syntax/dates/) を参照してください。
- **リスト全体を表すパラメータ**（Python、JavaScript、Go）: `status in $codes` と `status not in $codes` です。値はリストで、結果はリテラルのリストの場合と同じです。[パラメータ](/ja/syntax/parameters/#リスト全体) を参照してください。
- **波括弧: `${name}`** は `$name` と同じです。閉じられていない波括弧は、新しい errno 80、`unclosed parameter brace` を返します。
- **クエリのパラメータの列挙**: Python と JavaScript では `parameters(node)`、Go では `Parameters(node)` です。結果には、使用箇所ごとの名前、場所、範囲が含まれます。たとえば、パラメータごとに入力欄を表示する場合に使えます。
- **クエリが使わない値を受け入れるオプション**: Python では `allow_unused`、JavaScript では `allowUnused`、Go では `AllowUnused` です。デフォルトは、以前と同じくエラーです。Go では、オプションは新しい関数 `BindParamsWithOptions` で指定します。
- **クォートで囲んだ文字列内のテンプレート**。オプション `interpolate` で有効になります: `host like '${env}-%'`。値は演算子に合わせてエスケープされるため、正規表現の中でも `like` のパターンの中でも、常にテキストです。修飾子は独自の方法で値を書き出します。たとえば、ホストが `csv` という名前の修飾子を登録すると `${hosts:csv}` が使えます。組み込みの修飾子は `raw` だけです。デフォルトでは、クォートで囲んだ文字列はテキストのままです。[文字列テンプレート](/ja/syntax/parameters/#文字列テンプレート) を参照してください。
- **`ColumnRef`**: カラムの名前を表すパラメータの値です。`price > $limit` に `ColumnRef("min_price")` を渡すと、2 つのカラムを比較します。文字列の値は常に文字列です。
- **`Unset`**: 「フィルタなし」を表すパラメータの値です。条件は、クエリに存在しなかったかのように削除されます。`!=`、`not in`、`not` の場合も同じです。[Unset](/ja/syntax/parameters/#unset) を参照してください。
- **カラムリスト内のパラメータ**: `tags|split($sep)`、`host as h|href($base)`。columns パッケージには独自の `parameters` と `bindParams`（`bind_params`、`BindParams`）があり、オプションは同じです。新しい errno は 20 と 21 です。
- **validator の診断 `unknown_parameter`**（Python、JavaScript、Go）。重大度は `warning` です。ホストが定義していないパラメータが対象です。このチェックは、ホストが `diagnose` に名前のリストを渡した場合にだけ行われます: Python と JavaScript では `parameters`、Go では `Parameters` です。
- **エディタ**: `$` と `${` の後でパラメータ名を補完します。リストの中や、関数、transformer、renderer の引数の中でも補完します。新しいオプション `interpolate` は、クォートで囲んだ文字列内の `${name}` の補完、ハイライト、診断を追加し、`modifiers` は `${name:` の後の名前を指定します。Vue と React のコンポーネントには、`parameters`、`interpolate`、`modifiers` の props があります。`highlight()` と `tokenize()` も `interpolate` を受け付けます。

バグ修正:

- **`not (not a = 1)` が `not a = 1` と読み取られていました**（Python、JavaScript、Go）。そのため、フィルタは逆の行を見つけていました。現在は `a = 1` と同じです。
- **ClickHouse: `Z` またはオフセット付きの日時がデータベースのエラーになっていました**。対象は `DateTime` または `DateTime64` カラムで、クォートで囲んだ場合も同じでした。generator は `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)` を書き出すようになりました。
- **transformer の引数内のパラメータがバインドされていませんでした**（Python、JavaScript、Go）。`tags|split($sep)` はテキスト `$sep` で分割し、`bindParams` はエラー `unused parameter: sep` を返していました。
- **`diagnose` が、`values` の許可リストを持つカラムに対するパラメータに `value_not_allowed` を返していました。**
- **generator が、カラム参照だけのリストを拒否していました。** カラムがテキストでない場合です: `count in [status]` は型の不一致になっていました。
- **Go と JavaScript: リスト内のクォート付き要素の範囲に、クォートが含まれていませんでした。** Python と同じく、含まれるようになりました。
- **Go が `$00` を位置パラメータとして受け入れていました。** Python と JavaScript と同じく、エラーになりました。
- **`)` の前でキーのエラーが失われていました**（Python、JavaScript、Go）。`(a||upper = 1)` は空のキーを持つ条件として読まれていました。現在はエラーになります。
- **matcher と `diagnose` がネストしたカラムの `values` 許可リストを確認していませんでした**（Python、JavaScript、Go）。`user.role = 'bad'` は、SQL generator と同じくエラーになります。
- **日付カラムと、カラムを含むリストの比較で matcher が誤った結果を返していました**（Python、JavaScript、Go）。`day in [other_day]` は等しい日付に一致せず、`not in` が一致していました。
- **Go は非常に大きな番号の位置パラメータを受け付け**、Python は数千桁の番号で `ValueError` を出していました。現在はどちらも JavaScript と同じく `unbound parameter: $1` になります。
- **数千のセグメントを持つパスの処理に 2 次の時間がかかっていました。** SQL generator と、matcher の比較の右辺が対象です（Python、JavaScript、Go）。現在は線形の時間です。
- **キャストのチェーンが非常に大きな SQL を生成していました**（Python、JavaScript、Go）。`a|float|float|float|float|float|float = 0` は PostgreSQL で 353 KB の SQL になりました。SQL にカラムが `100` 回を超えて現れるチェーンはエラーになります。1 つの文でトランスフォーマーが `1000000` 文字を超える SQL を生成する場合もエラーです。
- **Go: `*big.Int` の値が SQL generator でエラーになり**、`[]*big.Int` のリスト内の null でプログラムが停止していました。現在はどちらも動作します。
- **Go: SQL generator のメモリ使用量がフィルタの長さの 2 乗に比例して増えていました。** 現在は線形に増えます。
- **シリアライズしたスキーマで、ネストしたカラム名の大文字と小文字が失われていました**（Python、JavaScript、Go）。`Name` が `name` になっていました。
- **エディタ: `a = $` の後の補完がパラメータを表示せず、`getQueryStatus()` が `a = $x` を未完成と判定していました。**

動作の変更:

- **スキーマのカラムではないクォートなしの値は、エラー `unknown column` になりました。** SQL generator と、スキーマ付きの matcher が対象です（Python、JavaScript、Go）。以前は、警告なしで文字列になっていました: `level = error` は `level = 'error'` と同じでした。クォートのないパターンも同様です: `host like web%`。そのような値はクォートで囲んでください。スキーマなしの matcher は変わりません。
- **スキーマ付きの matcher では、右辺のカラムがレコードにない場合、そのカラムは null になります。** SQL と同じく、null との比較は一致しません。以前は、カラムの名前が文字列として使われていました。そのような比較の前に `not` を付けると真になります。
- **transformer または renderer の引数内のクォートなしの `$` は、パラメータの始まりになります。** `split($)` はエラーになり、`split($x)` には値が必要です。テキストはクォートで囲んでください: `split('$')`。
- **Vue と React のコンポーネント: `parameters` のデフォルトは、空の配列ではなく `null` です。** 空の配列は、既知の名前が 1 つもないことを意味するようになったため、すべてのパラメータに警告が出ます。
- **AST でのクォートなしの日付の値の型は、`column` ではなく `date` になりました。** AST を読み取るプログラムは、この新しい種類に対応する必要があります。
- **パラメータの名前に使えるのは ASCII の英字、ASCII の数字、`_` だけになりました。** Python と Go も同じです。以前、この 2 つは `$имя` のようにあらゆる文字体系の文字を受け付けていました。そのような名前は、JavaScript と同じくエラー `invalid character in parameter name`（errno 5）になります。
- **1 回の bind に上限があります**（Python、JavaScript、Go）。リストパラメータの要素は `100000` 個、値の文字列は `10000000` 文字までです。値はクエリで使われるたびに数えられます。
- **スキーマのカラム名が大文字と小文字を区別するようになりました**（Python、JavaScript、Go）。SQL generator では以前から区別していました。`Host` と `host` は別のカラムで、ネストしたカラムでも同じです。スキーマに `host` しかない場合、`Host = 'x'` は `diagnose` とエディタで `unknown column` になります。以前は、大文字と小文字だけが異なる 2 つの名前が 1 つのカラムになり、一方の `values` リストが失われることがありました。エディタは補完候補の絞り込みでは引き続き大文字と小文字を区別しません。
- **1 つのキーまたはカラムのトランスフォーマーは最大 100 個です**（Python、JavaScript、Go）。これを超えると、フィルタでは errno 81、カラムリストでは errno 22 になります。ホストは parser の作成時に上限を変更できます（オプション `max_transformers`、`maxTransformers`、`MaxTransformers`）。[parser の上限](/ja/advanced/errors/#parser-の上限) を参照してください。
- **Go: モジュールパスが `github.com/iamtelescope/flyql/golang/v3` になりました。** Go では、バージョン 3 のモジュールのパスに `/v3` サフィックスが必要です。`go get github.com/iamtelescope/flyql/golang/v3` を実行し、各インポートに `/v3` を追加してください（例: `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`）。パッケージ名と API は変わりません。

## 2026.12.28
バージョン: **2.3.0**

テキストである値のための型キャスト、カラム式の serializer、validator の追加のチェックを含みます。2 つの変更は、既存のクエリに対して新しい診断を返す可能性があります。下記の「動作の変更」を参照してください。

新機能:

- **型キャスト `int` と `float`**（Python、JavaScript、Go）。別名は `toint` と `tofloat` です。`Map(String, String)` のような map カラムはテキストを保持するため、`log_attributes.status >= 500` はテキストを数値と比較していました。`log_attributes.status|int >= 500` は数値同士を比較するようになりました。数値でない値は null になり、クエリを止めません。`int` は丸めを行いません: `500.5` は null になります。`nan` と `inf` は null になります。比較は null に一致しません。これは `!=` と `not in` でも同じです。`status|int = null` は、存在しない値、または数値でない値に一致します。ルールは、ClickHouse、PostgreSQL、StarRocks、メモリ上の matcher で同じです。[Transformers](/ja/syntax/transformers/#型キャスト) を参照してください。
- **map カラムの値の型と、validator の診断 `number_for_text_value`**（Python、JavaScript、Go）。重大度は `error` です。ホストは、`map` カラムの値の型を設定できます: Go では `ValueType`、Python では `value_type`、JavaScript では `valueType` です。それが `string` のとき、`diagnose` は、その map の値と数値との比較に対してこの診断を返し、メッセージはキャストの名前を示します: `the values of 'attributes' are text; write attributes.status|int to compare as a number`。設定されていない場合は、何も変わりません。
- **validator の診断 `invalid_regex`**（Python、JavaScript、Go）。重大度は `error` です。RE2 の正規表現としてコンパイルできない `~` または `!~` のパターンが対象です。Go は、ホストが `SkipRegexCheck` を設定しない限り、このチェックを行います。Python は、`[re2]` extra がインストールされている場合に、ホストが `check_regex=False` を渡さない限り、このチェックを行います。JavaScript は、ホストが `diagnose` に `regexEngine` オプションを渡した場合に、このチェックを行います。
- **`invalid_datetime_literal` をエラーにする `diagnose` のオプション**: Go では `StrictDatetimeLiterals`、Python では `strict_datetime_literals`、JavaScript では `strictDatetimeLiterals` です。デフォルトは、以前と同じく警告です。
- **カラム式の serializer**（Python、JavaScript、Go）: Python と JavaScript では `serialize(columns)`、Go では `columns.Serialize(cols)` です。カラムリスト parser の逆の処理で、カラム式を組み立てたり変更したりするプログラムのためのものです。名前のセグメントは、必要な場合にクォートで囲まれ、文字列の引数はクォートで囲まれます。
- **AI エージェント向けのリファレンス**: 例はホストの transformer レジストリに従うため、ホストにない transformer がテキストに現れることはありません。ホストは、カラムのセクション用に 2 つ目のレジストリを渡すことができます。
- **エディタ**: transformer は、別の transformer の別名にできます（JavaScript では `aliasOf`）。エディタが別名を候補に出すのは、入力したテキストがその名前にしか当てはまらない場合だけです。

バグ修正:

- **generator が、transformer を持つキーに対する `in` リストを拒否していました**（Python、JavaScript、Go）。値の型がカラムの型と異なる場合です: `message|len in [1, 2]` はエラーになっていました。リストをカラムに対してチェックするのは、transformer を持たないキーの場合だけになりました。

動作の変更:

- **`diagnose` は、文字列リテラルを transformer チェーンの出力の型に対してチェックするようになりました。** `message|len = 'abc'` は `invalid_number_literal` を返します。以前は、transformer を持つキーはチェックされていませんでした。
- **`diagnose` は、以前は診断を返さなかったクエリに対して `invalid_regex` を返す可能性があります。** Go ではデフォルトで、Python では `re2` がインストールされている場合です。重大度 `error` の診断で停止するホストは、データベースより先に、そのようなクエリを停止するようになりました。
- **エディタは、すべてのキーに対して `int` と `float` を表示します。** これらは任意の型の入力を受け付けるためです。

## 2026.12.18
バージョン: **2.2.0**

StarRocks での `ilike` の修正、メモリ上の matcher と SQL generator で共通の `like` ルール、JavaScript の公開 `LIKE` matcher、数値でない文字列に対する validator の新しい診断を含みます。3 つの変更は、既存のクエリの結果、または `diagnose` の結果を変える可能性があります。下記の「動作の変更」を参照してください。

新機能:

- **validator の診断 `invalid_number_literal`**（Python、JavaScript、Go）。重大度は `error` です。カラムの型が `int` または `float` のとき、`diagnose` は数値でない文字列リテラルに対してこの診断を返します: `status = 'abc'`、`ratio >= 'high'`、`status in [1, 'two']`。データベースはそのような値をカラムの型に変換できないため、以前はクエリがデータベースで失敗していました。`'5'` や `'-1.5'` のように数値である文字列は有効です。対象の演算子は `=`、`!=`、`>`、`>=`、`<`、`<=`、`in`、`not in` です。transformer を持つキーはチェックされません。
- **`compileLike(pattern, ignoreCase)` と `matchLike(compiled, value, maxSteps)`** を `flyql/matcher` からエクスポートしました（JavaScript）。ホストは、パース済みのクエリなしで、matcher と同じルールと同じ処理量の上限で、`LIKE` パターンを文字列にマッチさせることができます。バックスラッシュで終わるパターンのように、FlyQL の文字列では表せないパターンも受け入れます。
- **AI エージェント向けのリファレンス: カラムリストの parse error errno 2**（`invalid character`、カラム名が始まるべき位置で発生）がエラーの一覧に入りました。`*` は存在しないというヒントが付いています。

バグ修正:

- **StarRocks: `ilike` が、StarRocks の拒否する SQL を生成していました**（Python、JavaScript、Go）。generator は `ILIKE` を書き出していましたが、StarRocks にこの演算子はありません。`level ilike 'err%'` は構文エラーで失敗していました。generator は `lower(level) LIKE lower('err%')` を書き出すようになりました。`not ilike` がすでに使っていたものと同じ形式です。これは、通常のカラム、JSON パス、map のキー、配列インデックス、struct フィールド、ネストしたカラムに適用されます。
- **matcher: `%` と `_` が改行に一致していませんでした**（Python、JavaScript、Go）。値 `two\nlines` に対して、`message like '%line%'` は matcher では false、ClickHouse、PostgreSQL、StarRocks では true でした。ワイルドカードは、SQL と同じく、すべての文字に一致するようになりました。スタックトレースのような複数行のログメッセージが、よくあるケースです。
- **Python と JavaScript の matcher: `%` でも `_` でもない文字の前にあるバックスラッシュが、パターンから取り除かれていました。** `path like 'C:\dir%'` は `C:dir` に一致し、`C:\dir\file` には一致していませんでした。そのようなバックスラッシュは、Go の matcher と SQL generator と同じく、リテラルのバックスラッシュになりました。`\%` と `\_` は、以前と同じく、リテラルの `%` と `_` です。

動作の変更:

- **matcher の `like`、`not like`、`ilike`、`not ilike` は、改行を含む値に対して異なる結果を返す可能性があります。** `%` と `_` が改行に一致するようになったためです。結果は、生成された SQL の結果と同じになりました。
- **Python と JavaScript の matcher では、`%` でも `_` でもない文字の前にバックスラッシュがあるパターンは、値の中にそのバックスラッシュを必要とするようになりました。**
- **`diagnose` は、以前は診断を返さなかったクエリに対してエラーを返す可能性があります**: `int` または `float` のカラムと、数値でない文字列との比較です。重大度 `error` の診断で停止するホストは、データベースより先に、そのようなクエリを停止するようになりました。
- **StarRocks の `ilike` の SQL は、形式が変わりました**（`lower(...) LIKE lower(...)`）。この SQL が選択する行は、`ILIKE` が選択するはずだった行です。

## 2026.12.06
バージョン: **2.1.0**

AI エージェント向けのリファレンス、キービルダー、カラムリストでのクォート付きカラム名、カラムリスト parser のエラー範囲、3 つの実装のセキュリティ監査による修正を含みます。2 つの修正は、以前は受け入れられていたクエリを拒否する可能性のある上限を追加します。1 つのクエリ内の条件は最大 512 個、期間は最大 999,999,999 秒です。下記の「動作の変更」を参照してください。

セキュリティ修正:

- **Go: `|` で始まるクエリがプロセスを停止させていました。** `Parse("|n")`、`|n=1`、`|n in [1]` は、エラーを返さずにパニックを起こしていました。transformer の前に名前がないキーは、3 つの言語で parse error `empty key`（errno 60）になりました。`|n in [1]` のように、Python と JavaScript が以前は受け入れていた形式も同様です。
- **`Duration` オブジェクトを経由した SQL インジェクション**（Python、JavaScript）。外部データから `Duration` を作るホスト、または `Duration` をパラメータとしてバインドするホストでは、SQL の interval にテキストを入れることができました。値 `0 SECOND) OR TRUE --` は、3 つの方言でフィルタを変えていました。`Duration` は、絶対値が 999,999,999 以下の整数と、単位 `s`、`m`、`h`、`d`、`w` のいずれかだけを受け入れるようになりました。コンストラクタ、パラメータのバインド、generator がそれぞれこのチェックを行うため、変更されたオブジェクトが SQL に入ることはありません。Go にも同じチェックがあります（`ValidateDuration`）。
- **Python の generator: 変更されたツリーの演算子が、チェックなしで SQL に入っていました**（ClickHouse、StarRocks）。`now()` または `ago()` との比較では、演算子のテキストが検証の前に書き出されていたため、演算子 `IS NOT NULL OR TRUE --` を持つツリーは `ts IS NOT NULL OR TRUE -- now()` を生成していました。parser がそのようなツリーを作ることはありませんが、外部データからツリーを構築または変更するホストでは起こり得ました。3 つの Python generator は、JavaScript と Go がすでにそうしていたように、すべての分岐の前に演算子を検証するようになりました。
- **長いフラットなクエリがスタックを使い切っていました。** `n=1 or n=1 or ...` には括弧がないため、深さの上限は適用されませんでしたが、そのツリーは条件ごとに 1 つの階層を持ちます。条件が 1,000 個あると、Python は SQL 生成、`diagnose`、パラメータのバインド、マッチングで `RecursionError` を送出していました。JavaScript はより多くの条件で同じように失敗し、Go の SQL 生成は条件の数の 2 乗に比例するメモリを割り当てていました。クエリ parser は、1 つのクエリ内の条件を最大 512 個まで受け入れるようになりました（errno 79、`maximum number of conditions exceeded`）。下記の「動作の変更」を参照してください。
- **JavaScript エディタ: 候補がクエリを変える可能性がありました。** エディタは、見つかったキーの名前やカラムの名前を、そのままクエリに入れていました。`x="x" or active` のようなデータ由来の名前や、カラムエディタでの `x, name as stolen` は、ユーザーが候補を確定するとクエリの構文になっていました。エディタは、そのような名前をクォートで囲むようになりました。ユーザーに表示されるラベルは変わりません。
- **JavaScript: `Object.prototype` の名前がスキーマチェックを通過し、レコードにマッチしていました。** `diagnose` は `constructor` や、`data.constructor` のようなネストされた名前に対して `unknown column` エラーを返さず、`match('constructor', {})` と `match('data.constructor', {data: {}})` は true でした。スキーマと matcher は、自身のプロパティだけを読み取るようになりました。そのような名前を持つ実際のフィールドは、以前と同じように動作します。
- **`SELECT` のエイリアスを経由した ClickHouse インジェクション**（Python、JavaScript、Go）。エイリアスはバッククォートで囲まれ、含まれるバッククォートだけが二重化されていました。ClickHouse はバッククォート識別子の中のバックスラッシュエスケープも解釈するため、閉じバッククォートの前のバックスラッシュが識別子を開いたままにし、その後ろのテキストが SQL になっていました。`` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` はサブクエリを実行していました。バックスラッシュは、エイリアスでもホストに由来するカラム名でも、二重化されるようになりました。信頼できないユーザーがカラムリストを書ける環境で ClickHouse の SQL を生成している場合は、アップグレードしてください。

新機能:

- **AI エージェント向けのリファレンス**（Python、JavaScript、Go）。FlyQL の構文とエラーコードを説明する短いテキストで、parser と同じソースから作られ、プロンプトで使うためのものです。ドキュメントサイトは、これを `llms.txt` と `llms-full.txt` としても配信します。
- **キービルダー: `format_key(segments)` と `format_key_segment(segment)`**（Python）、**`formatKey` / `formatKeySegment`**（JavaScript）、**`FormatKey` / `FormatKeySegment`**（Go）。セグメントからキーのテキストを構築し、parser が必要とする箇所にだけクォートとエスケープを追加するため、`parse_key(format_key(segments))` は同じセグメントを返します。[セグメントからキーを構築する](/ja/syntax/nested-keys/#セグメントからキーを構築する) を参照してください。
- **カラムリストでのクォート付きセグメント**（Python、JavaScript、Go）。カラム名は、フィルタのキーと同じクォートを受け入れます: `labels."my key"`、`data.'a.b'.c as x`。閉じられていないクォートは、新しい errno 19、`invalid column name` になります。
- **カラムリストの `ParserError` の範囲**（Python と JavaScript では `range`、Go では `Range`）。エラーの位置をコードポイント単位で示します。クエリの parse error の範囲と同じ単位です。
- **パース済みカラムのセグメント範囲**（`segment_ranges`、`segmentRanges`、`SegmentRanges`）。validator がこれを使うため、カラム名の 1 つのセグメントに対する診断は、名前にクォートや非 ASCII 文字がある場合でも、そのセグメントを指します。
- **Go: `transformers.NewRegistry()`** は空のレジストリを返します。transformer をまったく許可しないホスト、または独自の transformer だけを許可するホストのためのものです。ゼロ値の `Registry` は、安全に使えるようになりました。[カスタム Transformers](/ja/advanced/custom-transformers/#空のレジストリ) を参照してください。

バグ修正:

- **クォート付きキーセグメントの中の `|` が transformer を開始していました。** `'a|b' = 1` と `parse_key("'a|b'")` は失敗していました。`|` はセグメントの一部になりました。
- **エスケープされたバックスラッシュの後ろのクォートが、クォート付きキーを閉じていませんでした。** parser が `\'` をエスケープされたクォートとして読み取っていたため、`'a\\' = 1` は失敗していました。JavaScript エディタにも同じ不具合がありました。
- **デフォルトの `SELECT` エイリアスが、クォート付きセグメントの中の `|` で切られていました**（ClickHouse、PostgreSQL、StarRocks）。そのため、`m.'a|b'` と `m.'a|c'` は同じエイリアスになっていました。
- **SQL generator が、数値でないテキストを配列インデックスとして受け入れていました。** 結果は言語ごとに異なっていました。JavaScript は `tags.'1; DROP'` と `tags.1e3` をインデックス 1 として読み取り、非常に長い数値は無効な SQL を生成していました。Python は `1_0` とほかの文字体系の数字を受け入れていました。3 つの言語すべてが `tags.-1` を負のインデックスとして読み取っていました。配列インデックスは、3 つの言語で、`WHERE` でも `SELECT` でも、1 ～ 9 桁の ASCII 数字になりました。それ以外のテキストはすべてエラーです。
- **JavaScript の generator が、`constructor`、`toString`、その他の `Object.prototype` の名前をカラムとして読み取っていました。** `SELECT` は `Object` のような SQL を生成していました。これらの名前は、Python と Go と同じく、`SELECT` でもフィルタでも `unknown column` になりました。
- **PostgreSQL と StarRocks: 文字列値の中の BEL 文字と VT 文字が変わっていました。** generator はこれらを `\a` と `\v` として書き出していました。PostgreSQL にはそのようなエスケープがなく、文字 `a` と `v` として読み取ります。これらの文字は、そのままリテラルに入るようになりました。StarRocks のフォームフィードも同様です。`sql_string_literal` にも同じ修正があります。
- **StarRocks: JSON 文字列パスのクォート付きセグメントの中の `"` がパスを変えていました。** `js.'a"."b'` は、キー `a`、次にキー `b` を読み取っていました。StarRocks の JSON パスのクォート付き形式にはダブルクォートのエスケープがないため、そのようなセグメントはエラーになりました。
- **Python: 末尾に改行がある JSON キーがキーのチェックを通過していました**（ClickHouse、StarRocks）。JavaScript と Go と同じく、エラーになりました。
- **Go、PostgreSQL: `j.007` が JSON インデックス 7 として読み取られていました。** JavaScript と Python と同じく、エラーになりました。JSON インデックスに先頭のゼロはありません。
- **truthy 判定が、transformer の返す型を無視していました**（Python、JavaScript、Go。ClickHouse、PostgreSQL、StarRocks）。`name|len` は、数値と文字列の比較である `length(name) != ''` を生成し、`message|split('.')` は配列を `''` と比較していました。判定は、最後の transformer の出力型を使うようになりました。数値では `!= 0`、配列では `IS NOT NULL` です。`not name|len` にも同じ修正があります。
- **PostgreSQL: 変換された JSON 値の比較が、誤った型ガードを使っていました。** `data.x|len > 1` は `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1` を生成していました。ガードが右辺の数値から決まっていたため、条件はどの文字列に対しても false になり、`not (data.x|len > 1)` はどの行に対しても true になっていました。ガードは最初の transformer の入力型（`len` では `'string'`）から決まるようになり、変換された値にキャストは付きません。
- **ネストした値と `null` の比較が `= NULL` を生成していました**（Python、JavaScript、Go。ClickHouse、PostgreSQL、StarRocks）。これはどの行に対しても true になりません。`data.x = null`、`tags.k != null`、および配列インデックスや struct フィールドに対する同じ比較は、null 判定を生成するようになりました。たとえば、PostgreSQL では `"data"->>'x' IS NULL`、ClickHouse では `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` です。matcher と同じく、`= null` は null の値と存在しない値に対して true です。
- **matcher が、transformer の前に、存在しない値からテキストを作っていました**（Python、JavaScript、Go）。`field` を持たないレコードに対して、Python では `field|upper = 'NONE'` が、JavaScript では `field|upper = 'NULL'` が true になり、`field|len` は truthy でした。null の値や存在しない値に対する transformer は、SQL と同じく null を返すようになりました。`field|len` は false で、`field|upper = null` は true です。カスタム transformer が null の値を受け取ることはありません。
- **Go の matcher: ネイティブ配列の中へのパスが、存在しない値として読み取られていました。** レコード `{"arr": ["public", "secret"]}` に対して、`arr.0="public"` は false で、`not (arr.0="public")` は true でした。Python、JavaScript、SQL は逆の結果を返していました。JSON 文字列に由来する配列は動作していました。ネイティブの `[]any` も動作するようになりました。
- **matcher が、数値でないテキストを配列インデックスとして受け入れていました。** JavaScript は `arr.1junk` と `arr.1e0` をインデックス 1 として読み取っていました。Python は符号、スペース、`_` を受け入れ、Go は符号を受け入れていました。matcher は SQL generator のルールを使うようになりました。1 ～ 9 桁の ASCII 数字です。それ以外のテキストはすべて、存在しない値として読み取られます。
- **非常に大きい期間が、誤った interval を生成していました。** Go では、`ago(2635249153387078803w)` が秒への変換でオーバーフローし、別の数値になっていました。Python と JavaScript はその数値を SQL に書き出し、データベースが失敗していました。999,999,999 を超える期間の数値は、3 つの言語で parse error `invalid duration value`（errno 73）になりました。`ago(999999999w)` のように合計が 999,999,999 秒を超える期間も parse error（errno 73）になりました。PostgreSQL はこれに対して範囲エラーを返していました。
- **JavaScript エディタ: スキーマチェックの失敗が「問題なし」として表示されていました。** エディタは例外を捕捉し、診断を表示していませんでした。コード `invalid_ast` のエラー診断を 1 つ表示するようになりました。

動作の変更:

- **1 つのクエリに指定できる条件は最大 512 個です。** それより多い条件を持つクエリは errno 79 になります。ホストは `Parser` インスタンスで上限を変更できます（`max_conditions`、`maxConditions`、`MaxConditions`）。0 以下を指定すると上限がなくなります。1 つのキーに多くの値を指定するには、リスト（`id in [1, 2, 3]`）を使ってください。リストは 1 つの条件です。[parser の上限](/ja/advanced/errors/#parser-の上限) を参照してください。
- **期間は最大 999,999,999 秒です**（約 31 年）。これは 1 回の `ago()` 呼び出しの合計に対する上限です。各単位の数値も最大 999,999,999 です。 Python と JavaScript の `Duration` は、整数でない値、それより大きい値、未知の単位に対してエラーを送出します。
- **名前がないキーは parse error です**: `|upper = 1`、`|n in [1]`。
- **JavaScript のカラムリスト parser の位置**がコードポイントオフセットになりました。Python や Go と同じ単位です。絵文字のような基本多言語面の外にある文字を含まない入力では、何も変わりません。
- **パース済みカラムの `name` はソーステキストです。** クォートやエスケープを含む名前では、それらが保持されます（`labels."my key"`）。`segments` はデコードされた値を持ちます。クォートのない名前は変わりません。

## 2026.11.27
バージョン: **2.0.0**

3 つの実装のレビューで見つかった 6 件のセキュリティ修正、SQL generator のネストしたカラム、全言語でのあらゆる文字体系の文字を使ったクォートなしの名前への対応、Go の parser における Unicode の修正を含みます。JavaScript の matcher の 2 つの変更が既存のコードを壊す可能性があり、Go モジュールのインポートパスも新しくなったため、これはメジャーバージョンです。下記の「動作の変更」を参照してください。

セキュリティ修正:

- **`split()` の区切り文字を経由した PostgreSQL インジェクション**（Python、JavaScript、Go）。区切り文字は、通常の `'...'` リテラルの中で `\'` としてエスケープされていました。PostgreSQL がバックスラッシュエスケープを解釈するのは `E'...'` リテラルの中だけなので、クォートが文字列を閉じ、区切り文字の残りが SQL になっていました。`message|split("'))) OR TRUE --") has "x"` は、フィルタの周囲の条件を無効にしていました。区切り文字は方言対応の単一のエンコーダーを通るようになり、値にエスケープが必要な場合、PostgreSQL では `E'...'` を出力します。生成されたフラグメントを括弧で囲んでも、これは防げませんでした。
- **クォート付き struct パスセグメントを経由した StarRocks インジェクション**（Python、JavaScript、Go）。`STRUCT` パスのフィールドはエスケープなしでバッククォートの中に連結されていたため、クォート付きセグメント内のバッククォートが識別子を閉じていました: `` profile."role` = 0) OR TRUE -- " = 0 ``。各フィールドは個別にクォートされ、含まれるバッククォートは二重化されるようになりました。すべての演算子と `SELECT` が対象です。
- **JavaScript の `LIKE` / `ILIKE` がイベントループをブロックする可能性がありました。** matcher はパターンを `RegExp` にコンパイルしており、`%` ワイルドカードを多く含むパターンは、41 文字の値に対して際限なくバックトラックしていました。`LIKE` は、バックトラックしない専用の matcher を持つようになりました。この matcher はパターンを `%` ごとに分割し、各部分を左から右へ検索するため、処理量は値の長さとパターンの長さの合計に対して線形です。100 KB の値に対する 100 KB のパターンは数ミリ秒で終わります。1 種類のパターンだけはこれより多くの処理を必要とすることがあり、新しい処理量の上限がそれを止めます。下記の `maxLikeSteps` を参照してください。結果は `ILIKE` の大文字小文字のルールを含めて、以前と同じです。
- **Go の parser が 1 文字ごとにトークンをコピーしていました。** 長いリテラル、キー、リスト値、パラメータ名、transformer 引数があると、parser はその長さの 2 乗に比例するメモリを割り当てていました（40,000 バイトのリテラルで 874 MB）。parser は各トークンをバッファに集めるようになり、同じリテラルでの割り当ては 12 MB です。Go のカラムリスト parser にも、カラム名、エイリアス、transformer または renderer の名前、およびそれらの引数について同じ不具合があり（40,000 バイトのエイリアスで 822 MB）、同じ方法で修正されています。
- **Python の parser が、長いトークンに対して長さの 2 乗に比例する処理を行っていました。** クエリ parser、キー parser、カラムリスト parser は 1 文字ずつ文字列属性に追加しており、CPython はそのたびに文字列全体をコピーします。400,000 文字の値の解析には 4.4 秒、1.6 MB の値には 1 分を超える時間がかかっていました。parser は各トークンをリストに集めるようになり、400,000 文字の値は 0.35 秒で解析できます。
- **JavaScript の regex（`~`、`!~`）がイベントループをブロックする可能性がありました。** matcher は組み込みの `RegExp` を使っており、これはバックトラックします。`(a+)+$` のようなパターンは、41 文字の値に対して処理が終わりませんでした。matcher にはデフォルトの regex エンジンがなくなりました。ホストが新しい `regexEngine` オプションでエンジンを選択し、`RegExp` への暗黙のフォールバックはありません。下記の「動作の変更」を参照してください。

信頼できないユーザーがクエリを書ける環境で、PostgreSQL の SQL を生成していて `split` transformer が利用可能な場合、`STRUCT` カラムを持つスキーマに対して StarRocks の SQL を生成している場合、JavaScript の matcher を使っている場合、または Go か Python でクエリやカラムリストを解析していてその長さを制限していない場合は、アップグレードしてください。

新機能:

- **SQL generator のネストしたカラム**（Python、JavaScript、Go。ClickHouse、PostgreSQL、StarRocks）。generator のカラムは子カラムを持つことができ、それぞれの子カラムが独自の型、SQL 式、許可される値を持ちます。このとき `subject.kind` のようなキーは、`WHERE`、`SELECT`、値側のカラム参照のいずれでも、カラム `subject` の子カラム `kind` に解決されます。以前は、generator は最初のキーセグメントだけでカラムを探し、残りのセグメントはすべてそのカラムの中のパスとして読み取っていました。スキーマブリッジは、子カラムを validator とエディタに引き継ぎます。フラットなカラムの動作は以前と同じです。[ネストしたカラム](/ja/sql/#ネストしたカラム) を参照してください。
- **`to_flyql_schema(columns)`** を 3 つの Python 方言パッケージ（`flyql.generators.clickhouse`、`.postgresql`、`.starrocks`）に追加しました。ドキュメントにはこの関数が記載されていましたが、Python には存在しませんでした。Go と JavaScript には存在していました。
- **全言語で、あらゆる文字体系の文字と数字をクォートなしの名前に使えます。** Python と Go はすでに `имя = 'алиса'` を受け入れていましたが、JavaScript は ASCII のみを受け入れていたため、バックエンドが実行できるクエリをエディタがエラーとして表示していました。JavaScript のクエリ parser、カラムリスト parser、validator、エディタは同じルールを使うようになりました。あらゆる文字体系の文字または 10 進数字と、`_`、`-`、`:`、`/`、`@` です。それ以外の文字は従来どおりクォートが必要です。[キー名に使える文字](/ja/syntax/nested-keys/#キー名に使える文字) を参照してください。
- **`sql_string_literal(dialect, value)`**（Python）、**`sqlStringLiteral`**（JavaScript）、**`SQLStringLiteral`**（Go）。transformers パッケージからエクスポートされます。カスタム transformer は、SQL に埋め込む文字列引数のそれぞれにこれを使う必要があります。[カスタム Transformers](/ja/advanced/custom-transformers/#セキュリティ) を参照してください。
- **`quoteIdentifier(name)`** を `flyql/generators/starrocks` からエクスポートしました（JavaScript）。
- **`match()` と `Evaluator` の `regexEngine` オプション**（JavaScript）。`re2js` パッケージの `RE2JS` のような RE2 実装（推奨: 線形時間で動作し、Python と Go の matcher と同じ regex 方言です）、ファクトリ関数、または `'native'` を受け付けます。FlyQL は RE2 パッケージに依存していません。[JavaScript の Regex エンジン](/ja/syntax/pattern-matching/#javascript-の-regex-エンジン) を参照してください。
- **`match()` と `Evaluator` の `maxLikeSteps` オプション**（JavaScript）と、エクスポートされた定数 `DEFAULT_MAX_LIKE_STEPS`（10,000,000）。1 回の `like` / `ilike` 比較に対する処理量の上限です。0 以下を指定すると上限がなくなります。[JavaScript の LIKE 処理量の上限](/ja/syntax/pattern-matching/#javascript-の-like-処理量の上限) を参照してください。

バグ修正:

- **Go がキー内の非 ASCII 文字を文字化けさせていました。** キー parser はマルチバイト文字の各バイトをそれぞれ 1 文字として扱っていたため、`msg."é"` のセグメントは `Ã©` になっていました。キーセグメント、エスケープされた文字、transformer 引数が影響を受けます。Go のカラムリスト parser にも、エイリアスと transformer 引数について同じ不具合があり（`message as имя` は `ÐÐÑ` になっていました）、一部の非 ASCII カラム名を拒否していました。
- **非 ASCII 文字を含むキーの中の範囲。** Go では、非 ASCII 文字より後ろにあるキーセグメントと transformer の範囲が、コードポイントオフセットにバイトオフセットを足した値になっていたため、診断が右にずれた位置を指していました。JavaScript にも、絵文字のような基本多言語面の外にある文字について同じ不具合がありました。すべての範囲がコードポイントオフセットになりました。
- **Python と Go の ClickHouse generator が、非 ASCII のカラム名をクォートせずに出力していました。** ClickHouse はこれを拒否します。JavaScript の generator がすでにそうしていたように、名前はバッククォートで囲まれるようになりました。
- **validator が、値側の非 ASCII カラム参照に対して `invalid_column_value` を報告していました**（`name = имя` など）。このチェックは parser と同じ文字を受け入れるようになりました。
- **Python が、非常に長い数値に対して `ValueError` を送出していました。** `$1` のような位置パラメータや `ago(1h)` のような期間の数値が 4,300 桁を超えると、`parse()` は CPython の整数変換の上限による `ValueError` を送出していました。これは FlyQL のエラーではありません。長いパラメータインデックスは解析できるようになり、長い期間の数値は parser エラー `invalid duration value` になります。
- **JavaScript エディタ:** 非 ASCII の名前を持つカラムの子を入力している途中（`данные.го`）で、未知のカラムとして表示されなくなりました。

動作の変更:

- **Go: モジュールパスが `github.com/iamtelescope/flyql/golang/v2` になりました。** Go では、バージョン 2 のモジュールのパスに `/v2` サフィックスが必要です。`go get github.com/iamtelescope/flyql/golang/v2` を実行し、各インポートに `/v2` を追加してください（例: `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`）。パッケージ名と API は変わりません。
- **JavaScript の matcher: `~` と `!~` には `regexEngine` が必要です。** 指定しない場合、新しいコード `regex_engine_missing` の `FlyqlError` を送出します。以前の動作を維持するには、`{ regexEngine: 'native' }` を渡してください。ユーザーに由来するパターンを安全に扱うには、RE2 エンジンを渡してください。RE2 は、Python や Go と同様に、後方参照または先読みを含むパターンを拒否します。`like` と `ilike` を含むその他の演算子はすべて、影響を受けません。
- **JavaScript の matcher: `like` と `ilike` に処理量の上限があります。** 2 つの `%` の間にあり、リテラルテキストと `_` が混在するパターンの部分（`%a_b%` など）は、そのテキストが値の中に何度も現れると、線形を超える処理を必要とすることがあります。そのような 1 回の検索で文字の比較が 10,000,000 回に達すると、matcher は新しいコード `like_work_limit_exceeded` の `FlyqlError` を送出します。通常のパターンと値がこの上限に近づくことはなく、そのような部分を含まないパターンが制限されることはありません。上限をなくすには、`{ maxLikeSteps: 0 }` を渡してください。
- **Go のカラムリスト parser の位置**がコードポイントオフセットになりました。クエリ parser と同じ単位です。ASCII の入力では何も変わりません。非 ASCII の入力では、エラー位置と範囲がバイトオフセットから変わります。
- **Go と Python:** parser が保持するキーと値の間の演算子は最大 64 文字です。それより長い演算子文字の連続は以前からエラーでしたが、`unknown operator` メッセージは先頭の 64 文字を表示するようになりました。
- **修正対象のケースで生成される SQL** が変わります。PostgreSQL でクォートまたはバックスラッシュを含む `split` の区切り文字、StarRocks でバッククォートを含む struct フィールド名、Python と Go の ClickHouse で非 ASCII のカラム名が該当します。

ドキュメント:

- [カスタム Transformers](/ja/advanced/custom-transformers/#セキュリティ) には、transformer の SQL メソッドがユーザー入力を受け取ることはないと書かれていました。これは誤りで、引数はクエリ文字列に由来します。このセクションは、引数のエンコード方法を説明するようになりました。
- 新しいセクション: [キー名に使える文字](/ja/syntax/nested-keys/#キー名に使える文字)、[StarRocks](/ja/sql/starrocks/#struct-カラム) の struct カラム、[ClickHouse](/ja/sql/clickhouse/) の識別子のクォート。
- [パターンマッチ](/ja/syntax/pattern-matching/) とセキュリティポリシーに、JavaScript の `LIKE` matcher、その処理量の上限、regex エンジンのオプションを記載しました。
- ドキュメントがコードと一致していなかった箇所を修正しました。[カスタム Transformers](/ja/advanced/custom-transformers/) は、存在しない `TransformerType` を使っていました。正しい型は `Type` で、transformer には `description` メンバーがあり、Go の例はコンパイルできるようになりました。[カラム型](/ja/advanced/column-types/) は、`DateTime` を含む 13 個の値を記載しています。エディタの `debounceMs` のデフォルトは 150 ms です。[AST](/ja/advanced/ast/) のリストの例は `valuesTypes` を示しています。

## 2026.08.25
バージョン: **1.4.0**

ホスト側のオーバーレイに組み込まれたエディタ向けに、候補パネルをページのどこに配置するかを制御できるようにしました。

新機能:

- **`--flyql-panel-z-index`**（デフォルト `100`）。パネルの重なり順は固定値だったため、より上に来るオーバーレイを持つホストは `.flyql-panel` に直接ルールを書くしかありませんでした。ドロワーやモーダルは 100 をはるかに超えるのが普通で、エディタは動作しているのにパネルだけが完全に隠れていました。クエリは解析され、候補も計算されていましたが、何も表示されませんでした。
- **`FlyqlEditor` と `FlyqlColumns` の `panelContainer` プロップ**（デフォルト `body`、両パッケージ）。セレクタまたは要素を受け取り、`document.body` ではなくそこへパネルを描画して、その要素の重なりコンテキストを継承します。z-index の調整は不要です。解決できない指定は `body` に戻り、パネルを開くたびに再解決するため、エディタより後にマウントされたホストのオーバーレイでも機能します。
- **描画先ノードの `data-flyql-panel` 属性**。外側での `mousedown` でオーバーレイを閉じるホストが、内部のクラス名に依存せずパネルを判別できます。`panelContainer` を指定していればパネルはオーバーレイの子孫になるため、その判定自体が不要になります。

既存の利用者に変更はありません。パネルは従来どおり `document.body` に描画され、重なり順も 100 のままです。

## 2026.08.25
バージョン: **1.3.0**

エディタをホスト側のデザインシステムに組み込むためのフックを追加しました。1 行モード、クリアボタン、これまで固定値だったボックス寸法です。

新機能:

- **`FlyqlEditor` と `FlyqlColumns` の `multiline` プロップ**（デフォルト `true`、両パッケージ）。`false` ではフィールドが 1 行のままになります。Shift+Enter は改行を挿入せず、貼り付け・ドロップ・IME から届く改行は空白に置き換えられ、長いクエリは折り返さず横スクロールします。
- **`hasClear` と `clearButtonLabel` プロップ**（デフォルト `false` と `'Clear'`）。値があるときだけ末尾に現れるクリアボタンです。クリックすると通常の値更新の経路でフィールドが空になり — 候補パネルは閉じ、診断も手で消したときと同じように消えます — フォーカスが入力へ戻ります。
- **新しいテーマ変数** `--flyql-border-radius`、`--flyql-padding-block`、`--flyql-label-font-weight`、`--flyql-border-hover`。角丸、上下パディング、ラベルの太さ、ホバー時の枠線に対応します。デフォルト値は現状のままなので、ホストが設定するまで表示は変わりません。[テーマ設定](/ja/editor/theming/) を参照してください。

バグ修正:

- **先頭の余白がスクロールで消えなくなりました。** 入力欄の `padding-inline-start` にあり、横スクロールするボックスのパディングはスクロール位置 0 でしか存在しないため、スクロールしたクエリがラベルの下に潜り込んでいました。左右の余白は横スクロールしない `.flyql-<root>__container` が持つようになりました。
- **最大スクロール時にハイライト層がキャレットからずれなくなりました。** オーバーレイの `width: 100%` が `right` オフセットを上書きしており（絶対配置のボックスでは width が `right` に優先します）、2 つのテキスト層のスクロール量が食い違っていました。
- **`Home` と `End` が表示位置も動かします。** どちらも `preventDefault()` の後に選択範囲を設定するため、ブラウザ本来の scroll-into-view が働かず、スクロールするクエリではキャレットが画面外に出てキー操作が無反応に見えていました。

ドキュメント:

- `submit` イベントとキーボード表は Shift+Enter と記載していましたが、コンポーネントは以前から Ctrl/Cmd+Enter で発火します。全 11 ロケールで修正し、Shift+Enter の実際の動作も併記しました。

`.flyql-<root>__input` のパディングを直接上書きしているホストは確認してください。表示結果は同じですが、左右のパディングはコンテナ側に移りました。

## 2026.08.23
バージョン: **1.2.0**

エディタコンポーネントに、既存のアイコンと並ぶテキストラベルが追加されました。ラベルはフィールド左側のスロットに入ります。[エディタコンポーネント](/ja/editor/#ラベルとアイコン) を参照してください。

新機能:

- **`FlyqlEditor` と `FlyqlColumns` の `label` プロップ**（Vue・React 両パッケージ）。ラベルはフィールド内、クエリ文字列の前に描画されます。長すぎるラベルは入力欄を圧迫せず、フィールド幅の半分で省略記号に切り詰められます。クリックすると入力にフォーカスが移り、テキストラベルは入力のアクセシブル名になります。Vue では自由な内容を置ける `label` スロットも利用できます。
- **Vue の `icon` がプロップになりました**（従来はスロットのみ）。文字列（テキストとして描画）、コンポーネント、または組み込みグリフを消す `false` を受け取ります。`icon` スロットは引き続きプロップより優先されます。React では既存の `icon` レンダープロップも `false` を受け付けます。

動作の変更:

- **アイコンとラベルは新しい flex プレフィックス要素を共有します。** `.flyql-<root>__icon` は絶対配置ではなくなり `.flyql-<root>__prefix` の中に入りました。入力の左パディングもアイコン用の余白を確保しません。アイコンを自前で配置していたスタイルシートは修正が必要です。`--flyql-*` 変数を差し替えるだけのオーバーライドは影響を受けません。
- **`--flyql-code-font-family` のデフォルト値が実際のフォントスタックになりました** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`。単なる `monospace` はブラウザごとに別のフォントへ解決され（macOS の Chrome では Menlo、Safari では Courier）、アイコンとラベルが揃える基準のメトリクスが変わっていました。以前の動作にするには変数を明示的に設定してください。
- **組み込みの虫眼鏡グリフを viewBox 単位で 1 つ下げました**。リングと柄の全体ではなく、リングが文字に対して中央に来ます。

新しいテーマ変数 — `--flyql-label-color`、`--flyql-line-height`、`--flyql-prefix-gap`、`--flyql-icon-offset`、`--flyql-label-offset` — はラベル色、入力の行ボックス、アイコン・ラベル・文字の間隔、2 つの光学補正を制御します。[テーマ設定](/ja/editor/theming/) を参照してください。

## 2026.08.14
バージョン: **1.1.1**

バグ修正:

- **PostgreSQL generator における JSON パスの boolean 比較。** JSON パスに対する裸の boolean リテラル（`jsonb_column.enabled = true`）はデフォルトのテキスト比較にフォールスルーし、無効な SQL（`text = boolean`）を生成していました。一方、クォート付きの boolean（`= 'true'`）は `jsonb_typeof = 'string'` でガードされ、JSON の boolean に対して黙って何もマッチしませんでした。裸の boolean は、数値の処理と同様に `jsonb_typeof(...) = 'boolean'` ガードと `::boolean` キャストを生成するようになりました。Go、Python、JavaScript で修正されています。

## 2026.08.12
バージョン: **1.1.0**

カラムの `values` 許可リストが、SQL generator、メモリ上の matcher、validator にわたって一貫して — かつ意味のある場所でのみ — 強制されるようになりました。完全なセマンティクスは [値の許可リスト](/ja/syntax/values/#値の許可リスト) を参照してください。

動作の変更:

- **`in` / `not in` リストは許可リストに対して検証されます。** 許可リスト付きカラムの各リスト要素は SQL 生成時にチェックされ、許可リスト外の要素は黙って 0 行にマッチする代わりに `unknown value` で失敗するようになりました。null 要素とカラム参照は対象外です。従来はタイポを含むリスト要素でも SQL を生成していたクエリは、今後は拒否されます。
- **メモリ上の matcher が許可リストを強制します。** カラムが `values` を宣言するスキーマで評価する場合、許可リスト外の `=` / `!=` の値や `in` リスト要素は `unknown value` を送出します（従来は黙って評価され、generator とのパリティが崩れていました）。スキーマなしの評価は変更ありません。
- **新しい validator 診断 `value_not_allowed`。** `diagnose()` は、等値比較の値や in リスト要素がカラムの許可リスト外にある場合、位置情報付きのエラーを発行するようになりました。方言からコアへのスキーマブリッジ（`ToFlyQLSchema` / `toFlyQLSchema`）が `values` を引き継ぐようになったため、ブリッジされたスキーマもこの診断の対象になります。

カラムの強制を無効にするには、スキーマからそのカラムの `values` リストを削除してください。

バグ修正:

- **許可リスト付きカラムで `= null` が動作します。** null はドメイン値ではなく存在述語です。`values` 許可リストを持つカラムに対する `col = null` / `col != null` は、`unknown value` で失敗する代わりに `IS NULL` / `IS NOT NULL` を生成するようになりました。
- **パターンは許可リストに対してチェックされなくなりました。** 許可リスト付きカラムに対する `like` / `ilike` / `~` / `!~` パターンは通常どおり生成されます。従来は許可リストに文字どおり含まれないパターンはすべて拒否され、そのようなカラムでのパターンマッチが不可能でした。
- **Go の PostgreSQL generator は許可リストチェックの前に RHS のカラム参照を解決します。** 許可リスト付きカラムに対する `col = other_column` は、すべての generator でカラム同士の比較を生成するようになりました。従来は ClickHouse と StarRocks が受け付ける一方で、Go の PostgreSQL generator は `unknown value` で拒否していました。

ドキュメント:

- 新しい [値の許可リスト](/ja/syntax/values/#値の許可リスト) セクションと、三値論理に関する [NOT IN と SQL NULL](/ja/syntax/lists/#not-in-と-sql-null) の注記を全 11 ロケールに追加しました。

## 2026.07.21
バージョン: **1.0.2**

バグ修正:

- **非 ASCII 入力に対する一貫した文字オフセット。** parser は 3 言語すべてで入力を Unicode コードポイント単位でスキャンするようになり（Go は `[]rune`、JavaScript は `Array.from(text)` としてスキャン）、`Range` のオフセットはバイト幅や UTF-16 幅に関係なく 1 文字につき 1 ステップ進みます。従来はキリル文字などのマルチバイト文字やサロゲートペア文字で、Go、JavaScript、Python の各ポート間のオフセットがずれていました。
- **`tokenize()` のコードポイント単位のトークンオフセット。** `tokenize()` はすべての言語で `start` / `end` を Unicode コードポイントオフセットとして報告するようになり、あらゆる入力に対して Python、Go、JavaScript で同一になります。従来、非 ASCII（およびサロゲートペア）文字に対して Go はバイト幅、JavaScript は UTF-16 コードユニット幅のトークンスパンを出力し、隙間のないオフセットという不変条件が崩れていました。
- **有効な PostgreSQL 文字列エスケープ。** PostgreSQL generator は、クォートや改行などのバックスラッシュエスケープを含む値に対してエスケープ文字列リテラル（`E'...'`）を出力するようになりました。プレーンな `'...'` リテラルは `standard_conforming_strings`（デフォルト）の下ではバックスラッシュをリテラルとして扱うため、無効な SQL を生成する可能性がありました。エスケープが不要な値は引き続きプレーンな `'...'` として出力されます。

## 2026.05.08
バージョン: **1.0.0**

最初の公開リリース。
