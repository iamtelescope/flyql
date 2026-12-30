---
title: 변경 로그
---

## 2026.12.30
버전: **3.0.0**

대시보드를 위한 파라미터를 담았습니다. 리스트 전체, 중괄호로 감싼 이름, 따옴표로 감싼 문자열 안의 템플릿, 값으로 쓰는 컬럼, "필터 없음"을 뜻하는 값, 그리고 컬럼 목록의 파라미터입니다. 에디터는 이름을 자동 완성하고 검사합니다. 이전에는 받아들이던 일부 쿼리가 이제 오류이며, 가장 중요한 것은 컬럼이 아닌 따옴표 없는 단어입니다. 아래의 동작 변경을 참고하세요.

새로운 기능:

- **따옴표 없는 날짜 리터럴** (Python, JavaScript, Go): `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. 리터럴 종류는 `date`이며, 결과는 따옴표로 감싼 텍스트와 같습니다. 이전에는 이런 값이 컬럼 참조였고 검증기가 오류를 냈습니다. 에디터와 `highlight()`는 날짜를 `flyql-date` 클래스로 표시하며, 색상은 `--flyql-date-color`입니다. [날짜](/ko/syntax/dates/)를 참고하세요.
- **리스트 전체인 파라미터** (Python, JavaScript, Go): `status in $codes`와 `status not in $codes`. 값은 리스트이며 결과는 리터럴 리스트와 같습니다. [파라미터](/ko/syntax/parameters/#리스트-전체)를 참고하세요.
- **중괄호: `${name}`** 표기는 `$name`과 같습니다. 닫히지 않은 중괄호는 새 errno 80, `unclosed parameter brace`를 냅니다.
- **쿼리의 파라미터 열거**: Python과 JavaScript에서는 `parameters(node)`, Go에서는 `Parameters(node)`입니다. 결과에는 각 사용의 이름, 위치 종류, 범위가 있습니다. 예를 들어 파라미터마다 입력 필드를 표시할 때 쓸 수 있습니다.
- **쿼리가 사용하지 않는 값을 받아들이는 옵션**: Python에서는 `allow_unused`, JavaScript에서는 `allowUnused`, Go에서는 `AllowUnused`입니다. 기본값은 이전처럼 오류입니다. Go에서는 옵션이 새 함수 `BindParamsWithOptions`에 있습니다.
- **따옴표로 감싼 문자열 안의 템플릿**, `interpolate` 옵션으로 켭니다: `host like '${env}-%'`. 값은 연산자에 맞춰 이스케이프되므로 정규 표현식과 `like` 패턴에서 항상 텍스트입니다. 수정자는 자신만의 방식으로 값을 씁니다. 예를 들어 호스트가 `csv`라는 이름의 수정자를 등록하면 `${hosts:csv}`를 쓸 수 있습니다. 내장 수정자는 `raw`뿐입니다. 기본적으로 따옴표로 감싼 문자열은 텍스트로 남습니다. [문자열 템플릿](/ko/syntax/parameters/#문자열-템플릿)을 참고하세요.
- **`ColumnRef`**: 컬럼의 이름을 나타내는 파라미터 값입니다. `price > $limit`에 `ColumnRef("min_price")`를 주면 두 컬럼을 비교합니다. 문자열 값은 항상 문자열입니다.
- **`Unset`**: "필터 없음"을 나타내는 파라미터 값입니다. 조건은 쿼리에 없었던 것처럼 제거되며, `!=`, `not in`, `not`에서도 마찬가지입니다. [Unset](/ko/syntax/parameters/#unset)을 참고하세요.
- **컬럼 목록의 파라미터**: `tags|split($sep)`, `host as h|href($base)`. columns 패키지에는 자체 `parameters`와 `bindParams`(`bind_params`, `BindParams`)가 있으며 옵션은 같습니다. 새 errno는 20과 21입니다.
- **검증기 진단 `unknown_parameter`** (Python, JavaScript, Go), 심각도 `warning`. 호스트가 정의하지 않은 파라미터가 대상입니다. 이 검사는 호스트가 `diagnose`에 이름 목록을 줄 때에만 실행됩니다: Python과 JavaScript에서는 `parameters`, Go에서는 `Parameters`입니다.
- **에디터**: `$`와 `${` 뒤에서 파라미터 이름을 자동 완성합니다. 리스트 안과 함수, transformer, renderer의 인수 안에서도 동작합니다. 새 옵션 `interpolate`는 따옴표로 감싼 문자열 안의 `${name}`에 대한 자동 완성, 강조, 진단을 추가하고, `modifiers`는 `${name:` 뒤에 올 이름을 지정합니다. Vue와 React 컴포넌트에는 `parameters`, `interpolate`, `modifiers` props가 있습니다. `highlight()`와 `tokenize()`도 `interpolate`를 받습니다.

버그 수정:

- **`not (not a = 1)`을 `not a = 1`로 읽었습니다** (Python, JavaScript, Go). 그래서 필터가 반대 행을 찾았습니다. 이제 `a = 1`과 같습니다.
- **ClickHouse: `Z`나 오프셋이 있는 날짜와 시간이 데이터베이스 오류를 냈습니다**. `DateTime` 또는 `DateTime64` 컬럼에서, 따옴표로 감싼 경우에도 그랬습니다. 이제 생성기는 `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`를 씁니다.
- **transformer 인수의 파라미터가 바인딩되지 않았습니다** (Python, JavaScript, Go). `tags|split($sep)`은 텍스트 `$sep`으로 나누었고, `bindParams`는 `unused parameter: sep` 오류를 냈습니다.
- **`diagnose`가 `values` 허용 목록이 있는 컬럼의 파라미터에 `value_not_allowed`를 냈습니다.**
- **생성기가 컬럼 참조만 있는 리스트를 거부했습니다.** 컬럼이 텍스트가 아닐 때였습니다: `count in [status]`는 타입 불일치 오류를 냈습니다.
- **Go와 JavaScript: 리스트에서 따옴표로 감싼 요소의 범위에 따옴표가 포함되지 않았습니다.** 이제 Python에서처럼 포함됩니다.
- **Go가 `$00`을 위치 기반 파라미터로 받아들였습니다.** 이제 Python과 JavaScript에서처럼 오류입니다.
- **`)` 앞에서 키의 오류가 사라졌습니다**(Python, JavaScript, Go). `(a||upper = 1)`이 빈 키를 가진 조건으로 읽혔습니다. 이제 오류입니다.
- **매처와 `diagnose`가 중첩 컬럼의 `values` 허용 목록을 확인하지 않았습니다**(Python, JavaScript, Go). `user.role = 'bad'`는 이제 SQL 생성기에서처럼 오류입니다.
- **날짜 컬럼과 컬럼이 들어 있는 리스트에서 매처가 잘못된 결과를 냈습니다**(Python, JavaScript, Go). `day in [other_day]`는 같은 날짜를 찾지 못했고 `not in`은 찾았습니다.
- **Go는 번호가 매우 큰 위치 파라미터를 받아들였고**, Python은 수천 자리 숫자에 `ValueError`를 냈습니다. 이제 둘 다 JavaScript처럼 `unbound parameter: $1`을 냅니다.
- **세그먼트가 수천 개인 경로를 처리하는 데 이차 시간이 걸렸습니다.** SQL 생성기와, 매처에서는 비교의 오른쪽이 해당됩니다(Python, JavaScript, Go). 이제 선형 시간입니다.
- **캐스트 체인이 매우 큰 SQL을 만들었습니다**(Python, JavaScript, Go). `a|float|float|float|float|float|float = 0`은 PostgreSQL에서 353 KB의 SQL이 되었습니다. SQL에 컬럼이 `100`번 넘게 나타나는 체인은 이제 오류이며, 한 문장에서 변환기가 `1000000`자를 넘는 SQL을 만드는 경우도 오류입니다.
- **Go: `*big.Int` 값이 SQL 생성기에서 오류를 냈고**, `[]*big.Int` 목록의 null은 프로그램을 중단시켰습니다. 이제 둘 다 동작합니다.
- **Go: SQL 생성기의 메모리 사용량이 필터 길이의 제곱에 비례해 늘어났습니다.** 이제 선형으로 늘어납니다.
- **직렬화한 스키마에서 중첩 컬럼 이름의 대소문자가 사라졌습니다**(Python, JavaScript, Go). `Name`이 `name`이 되었습니다.
- **에디터: `a = $` 뒤의 자동 완성이 파라미터를 표시하지 않았고, `getQueryStatus()`는 `a = $x`가 완전하지 않다고 했습니다.**

동작 변경:

- **스키마의 컬럼이 아닌 따옴표 없는 값은 이제 `unknown column` 오류입니다.** SQL 생성기와 스키마가 있는 매처에 적용됩니다(Python, JavaScript, Go). 이전에는 경고 없이 문자열이 되었습니다: `level = error`는 `level = 'error'`와 같았습니다. 따옴표 없는 패턴도 마찬가지입니다: `host like web%`. 그런 값은 따옴표로 감싸세요. 스키마가 없는 매처는 달라지지 않습니다.
- **스키마가 있는 매처에서, 오른쪽에 있는 컬럼이 레코드에 없으면 null입니다.** SQL에서처럼 이 값과의 비교는 일치하지 않습니다. 이전에는 컬럼의 이름을 문자열로 사용했습니다. 이런 비교 앞에 `not`을 붙이면 참이 됩니다.
- **transformer나 renderer의 인수에서 따옴표 없는 `$`는 파라미터를 시작합니다.** `split($)`은 이제 오류이고, `split($x)`에는 값이 필요합니다. 텍스트는 따옴표로 감싸세요: `split('$')`.
- **Vue와 React 컴포넌트: `parameters`의 기본값은 빈 배열이 아니라 `null`입니다.** 이제 빈 배열은 알려진 이름이 하나도 없다는 뜻이므로 모든 파라미터에 경고가 나옵니다.
- **AST에서 따옴표 없는 날짜의 값 타입은 이제 `column`이 아니라 `date`입니다.** AST를 읽는 프로그램은 이 새로운 종류를 알아야 합니다.
- **파라미터 이름에는 ASCII 문자, ASCII 숫자, `_`만 쓸 수 있습니다.** 이제 Python과 Go에서도 같습니다. 이전에는 이 두 언어가 `$имя`처럼 모든 문자 체계의 글자를 받아들였습니다. 이런 이름은 이제 JavaScript에서처럼 `invalid character in parameter name` 오류(errno 5)를 냅니다.
- **한 번의 bind에 제한이 있습니다**(Python, JavaScript, Go). 목록 파라미터의 요소는 `100000`개, 값의 문자열은 `10000000`자까지입니다. 값은 쿼리에서 사용될 때마다 계산됩니다.
- **스키마의 컬럼 이름이 이제 대소문자를 구분합니다**(Python, JavaScript, Go). SQL 생성기에서는 항상 그랬습니다. `Host`와 `host`는 서로 다른 컬럼이며, 중첩 컬럼도 마찬가지입니다. 스키마에 `host`만 있으면 `Host = 'x'`는 이제 `diagnose`와 에디터에서 `unknown column`이 됩니다. 이전에는 대소문자만 다른 두 이름이 하나의 컬럼이 되어 한쪽의 `values` 목록이 사라질 수 있었습니다. 에디터는 자동 완성 항목을 걸러낼 때 여전히 대소문자를 무시합니다.
- **키 또는 컬럼 하나의 변환기는 최대 100개입니다**(Python, JavaScript, Go). 이를 넘으면 필터에서는 errno 81, 컬럼 목록에서는 errno 22가 됩니다. 호스트는 파서를 만들 때 제한을 바꿀 수 있습니다. 옵션은 `max_transformers`, `maxTransformers`, `MaxTransformers`입니다. [파서 제한](/ko/advanced/errors/#파서-제한)을 참고하세요.
- **Go: 모듈 경로가 이제 `github.com/iamtelescope/flyql/golang/v3`입니다.** Go는 버전 3 모듈의 경로에 `/v3` 접미사를 요구합니다. `go get github.com/iamtelescope/flyql/golang/v3`를 실행하고 모든 import에 `/v3`를 추가하세요. 예: `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. 패키지 이름과 API는 바뀌지 않습니다.

## 2026.12.28
버전: **2.3.0**

텍스트인 값을 위한 타입 캐스트, 컬럼 표현식 직렬화기, 그리고 검증기의 추가 검사를 담았습니다. 변경 두 건은 기존 쿼리에 새 진단을 낼 수 있습니다. 아래의 동작 변경을 참고하세요.

새로운 기능:

- **타입 캐스트 `int`와 `float`** (Python, JavaScript, Go). 또 다른 이름은 `toint`와 `tofloat`입니다. `Map(String, String)` 같은 map 컬럼은 텍스트를 담으므로, `log_attributes.status >= 500`은 텍스트를 숫자와 비교했습니다. 이제 `log_attributes.status|int >= 500`은 숫자끼리 비교합니다. 숫자가 아닌 값은 null이 되며 쿼리를 멈추지 않습니다. `int`는 반올림하지 않습니다: `500.5`는 null이 됩니다. `nan`과 `inf`는 null이 됩니다. 비교는 null과 일치하지 않으며, `!=`와 `not in`도 마찬가지입니다. `status|int = null`은 없는 값이나 숫자가 아닌 값과 일치합니다. 규칙은 ClickHouse, PostgreSQL, StarRocks, 메모리 내 매처에서 같습니다. [Transformers](/ko/syntax/transformers/#타입-캐스트)를 참고하세요.
- **map 컬럼의 값 타입과 검증기 진단 `number_for_text_value`** (Python, JavaScript, Go), 심각도 `error`. 호스트는 `map` 컬럼의 값 타입을 설정할 수 있습니다: Go에서는 `ValueType`, Python에서는 `value_type`, JavaScript에서는 `valueType`입니다. 이 값이 `string`이면 `diagnose`는 그 map의 값을 숫자와 비교할 때 이 진단을 내며, 메시지는 캐스트의 이름을 알려 줍니다: `the values of 'attributes' are text; write attributes.status|int to compare as a number`. 설정하지 않으면 아무것도 달라지지 않습니다.
- **검증기 진단 `invalid_regex`** (Python, JavaScript, Go), 심각도 `error`. RE2 정규 표현식으로 컴파일되지 않는 `~` 또는 `!~` 패턴이 대상입니다. Go는 호스트가 `SkipRegexCheck`를 설정하지 않는 한 이 검사를 합니다. Python은 `[re2]` extra가 설치되어 있을 때, 호스트가 `check_regex=False`를 넘기지 않는 한 이 검사를 합니다. JavaScript는 호스트가 `diagnose`에 `regexEngine` 옵션을 줄 때 이 검사를 합니다.
- **`invalid_datetime_literal`을 오류로 만드는 `diagnose` 옵션**: Go에서는 `StrictDatetimeLiterals`, Python에서는 `strict_datetime_literals`, JavaScript에서는 `strictDatetimeLiterals`입니다. 기본값은 이전처럼 경고입니다.
- **컬럼 표현식 직렬화기** (Python, JavaScript, Go): Python과 JavaScript에서는 `serialize(columns)`, Go에서는 `columns.Serialize(cols)`입니다. 컬럼 목록 파서의 역연산이며, 컬럼 표현식을 만들거나 바꾸는 프로그램을 위한 것입니다. 이름 세그먼트는 필요할 때 따옴표로 감싸고, 문자열 인수는 따옴표로 감쌉니다.
- **AI 에이전트를 위한 참조**: 예제가 호스트의 transformer 레지스트리를 따르므로, 호스트에 없는 transformer가 텍스트에 나오지 않습니다. 호스트는 컬럼 섹션을 위한 두 번째 레지스트리를 줄 수 있습니다.
- **에디터**: transformer는 다른 transformer의 또 다른 이름이 될 수 있습니다(JavaScript에서는 `aliasOf`). 에디터는 입력한 텍스트가 그 이름에만 맞을 때에만 또 다른 이름을 제안합니다.

버그 수정:

- **생성기가 transformer가 있는 키의 `in` 리스트를 거부했습니다** (Python, JavaScript, Go). 값의 타입이 컬럼의 타입과 다를 때였습니다: `message|len in [1, 2]`는 오류였습니다. 이제 transformer가 없는 키에 대해서만 리스트를 컬럼에 맞춰 검사합니다.

동작 변경:

- **`diagnose`는 이제 문자열 리터럴을 transformer 체인의 출력 타입에 맞춰 검사합니다.** `message|len = 'abc'`는 `invalid_number_literal`을 냅니다. 이전에는 transformer가 있는 키를 검사하지 않았습니다.
- **`diagnose`는 이전에 진단을 내지 않던 쿼리에 `invalid_regex`를 낼 수 있습니다.** Go에서는 기본으로, Python에서는 `re2`가 설치되어 있을 때입니다. 심각도 `error`인 진단에서 멈추는 호스트는 이제 데이터베이스보다 먼저 그런 쿼리를 멈춥니다.
- **에디터는 모든 키에 `int`와 `float`를 표시합니다.** 이 둘은 모든 타입의 입력을 받기 때문입니다.

## 2026.12.18
버전: **2.2.0**

StarRocks의 `ilike` 수정, 메모리 내 매처와 SQL 생성기에 공통으로 적용되는 하나의 `like` 규칙, JavaScript의 공개 `LIKE` 매처, 그리고 숫자가 아닌 문자열에 대한 새 검증기 진단을 담았습니다. 변경 세 건은 기존 쿼리의 결과나 `diagnose`의 결과를 바꿀 수 있습니다. 아래의 동작 변경을 참고하세요.

새로운 기능:

- **검증기 진단 `invalid_number_literal`** (Python, JavaScript, Go), 심각도 `error`. 컬럼 타입이 `int` 또는 `float`일 때 `diagnose`는 숫자가 아닌 문자열 리터럴에 이 진단을 냅니다: `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. 데이터베이스는 그런 값을 컬럼의 타입으로 변환할 수 없으므로, 이전에는 쿼리가 데이터베이스에서 실패했습니다. `'5'`나 `'-1.5'`처럼 숫자인 문자열은 유효합니다. 대상 연산자는 `=`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `not in`입니다. transformer가 있는 키는 검사하지 않습니다.
- **`compileLike(pattern, ignoreCase)`와 `matchLike(compiled, value, maxSteps)`** (JavaScript). `flyql/matcher`에서 내보냅니다. 호스트는 파싱된 쿼리 없이, 매처와 같은 규칙과 같은 작업량 제한으로 `LIKE` 패턴을 문자열과 매칭할 수 있습니다. 백슬래시로 끝나는 패턴처럼 FlyQL 문자열에 담을 수 없는 패턴도 받아들입니다.
- **AI 에이전트를 위한 참조: 컬럼 목록 파서 오류 errno 2**(`invalid character`, 컬럼 이름이 시작해야 하는 위치에서 발생)가 이제 오류 목록에 있으며, `*`는 존재하지 않는다는 힌트가 붙어 있습니다.

버그 수정:

- **StarRocks: `ilike`가 StarRocks가 거부하는 SQL을 만들었습니다** (Python, JavaScript, Go). 생성기가 StarRocks에 없는 `ILIKE`를 썼기 때문에 `level ilike 'err%'`는 구문 오류로 실패했습니다. 이제 생성기는 `lower(level) LIKE lower('err%')`를 씁니다. `not ilike`가 이미 쓰던 것과 같은 형태입니다. 이는 일반 컬럼, JSON 경로, map 키, 배열 인덱스, struct 필드, 중첩 컬럼에 적용됩니다.
- **매처: `%`와 `_`가 줄바꿈과 일치하지 않았습니다** (Python, JavaScript, Go). 값 `two\nlines`에 대해 `message like '%line%'`는 매처에서는 거짓이었고 ClickHouse, PostgreSQL, StarRocks에서는 참이었습니다. 이제 와일드카드는 SQL에서처럼 모든 문자와 일치합니다. 스택 트레이스처럼 여러 줄로 된 로그 메시지가 흔한 경우입니다.
- **Python과 JavaScript 매처: `%`나 `_`가 아닌 문자 앞의 백슬래시가 패턴에서 제거되었습니다.** `path like 'C:\dir%'`는 `C:dir`과 일치했고 `C:\dir\file`과는 일치하지 않았습니다. 이제 그런 백슬래시는 Go 매처와 SQL 생성기에서처럼 리터럴 백슬래시입니다. `\%`와 `\_`는 이전처럼 리터럴 `%`와 `_`입니다.

동작 변경:

- **매처의 `like`, `not like`, `ilike`, `not ilike`는 줄바꿈이 있는 값에 대해 다른 결과를 낼 수 있습니다.** 이제 `%`와 `_`가 줄바꿈과 일치하기 때문입니다. 결과는 이제 생성된 SQL의 결과와 같습니다.
- **Python과 JavaScript 매처에서 `%`나 `_`가 아닌 문자 앞에 백슬래시가 있는 패턴은 이제 값에 그 백슬래시가 있어야 합니다.**
- **`diagnose`는 이전에 진단을 내지 않던 쿼리에 오류를 낼 수 있습니다**: `int` 또는 `float` 컬럼을 숫자가 아닌 문자열과 비교하는 경우입니다. 심각도 `error`인 진단에서 멈추는 호스트는 이제 데이터베이스보다 먼저 그런 쿼리를 멈춥니다.
- **StarRocks `ilike` SQL의 형태가 달라졌습니다** (`lower(...) LIKE lower(...)`). 이 SQL이 선택하는 행은 `ILIKE`가 선택하려던 행입니다.

## 2026.12.06
버전: **2.1.0**

AI 에이전트를 위한 참조, 키 빌더, 컬럼 목록의 따옴표로 감싼 컬럼 이름, 컬럼 목록 파서의 오류 범위, 그리고 세 구현에 대한 보안 감사에서 나온 수정을 담았습니다. 수정 두 건은 이전에는 받아들이던 쿼리를 거부할 수 있는 제한을 추가합니다. 쿼리 하나의 조건은 최대 512개이고, 기간은 최대 999,999,999초입니다. 아래의 동작 변경을 참고하세요.

보안 수정:

- **Go: `|`로 시작하는 쿼리가 프로세스를 멈췄습니다.** `Parse("|n")`, `|n=1`, `|n in [1]`은 오류를 반환하지 않고 패닉을 일으켰습니다. 이제 transformer 앞에 이름이 없는 키는 세 언어 모두에서 파서 오류 `empty key`(errno 60)를 냅니다. `|n in [1]`처럼 Python과 JavaScript가 이전에 받아들이던 형태도 마찬가지입니다.
- **`Duration` 객체를 통한 SQL 인젝션** (Python, JavaScript). 외부 데이터로 `Duration`을 만들거나 `Duration`을 파라미터로 바인딩하는 호스트에서는 SQL interval에 텍스트가 들어갈 수 있었습니다. 값 `0 SECOND) OR TRUE --`는 세 방언 모두에서 필터를 바꿨습니다. 이제 `Duration`은 절댓값이 999,999,999 이하인 정수와 `s`, `m`, `h`, `d`, `w` 중 하나의 단위만 받아들입니다. 생성자, 파라미터 바인딩, 생성기가 각각 이 검사를 하므로, 변경된 객체가 SQL에 들어갈 수 없습니다. Go에도 같은 검사(`ValidateDuration`)가 있습니다.
- **Python 생성기: 변경된 트리의 연산자가 검사 없이 SQL에 들어갔습니다** (ClickHouse, StarRocks). `now()` 또는 `ago()`와의 비교에서 연산자 텍스트를 검증하기 전에 출력했기 때문에, 연산자가 `IS NOT NULL OR TRUE --`인 트리는 `ts IS NOT NULL OR TRUE -- now()`를 만들었습니다. 파서는 그런 트리를 만들지 않습니다. 외부 데이터로 트리를 만들거나 변경하는 호스트라면 만들 수 있었습니다. 이제 세 Python 생성기는 JavaScript와 Go가 이미 하던 것처럼 모든 분기 앞에서 연산자를 검증합니다.
- **긴 평면 쿼리가 스택을 모두 사용했습니다.** `n=1 or n=1 or ...`에는 괄호가 없어서 깊이 제한이 적용되지 않았지만, 그 트리는 조건마다 한 단계씩 깊어집니다. 조건이 1,000개이면 Python은 SQL 생성, `diagnose`, 파라미터 바인딩, 매칭에서 `RecursionError`를 발생시켰습니다. JavaScript는 조건이 더 많을 때 같은 방식으로 실패했고, Go의 SQL 생성은 조건 수의 제곱에 비례하는 메모리를 할당했습니다. 이제 쿼리 파서는 쿼리 하나에 최대 512개의 조건을 받아들입니다(errno 79, `maximum number of conditions exceeded`). 아래의 동작 변경을 참고하세요.
- **JavaScript 에디터: 제안이 쿼리를 바꿀 수 있었습니다.** 에디터는 탐색된 키나 컬럼의 이름을 그대로 쿼리에 넣었습니다. `x="x" or active` 같은 데이터에서 온 이름이나 컬럼 에디터의 `x, name as stolen` 같은 이름은 사용자가 제안을 수락하면 쿼리 구문이 되었습니다. 이제 에디터는 그런 이름을 따옴표로 감쌉니다. 사용자가 보는 라벨은 바뀌지 않습니다.
- **JavaScript: `Object.prototype`의 이름이 스키마 검사를 통과하고 레코드와 일치했습니다.** `diagnose`는 `constructor`나 `data.constructor` 같은 중첩된 이름에 `unknown column` 오류를 내지 않았고, `match('constructor', {})`와 `match('data.constructor', {data: {}})`는 참이었습니다. 이제 스키마와 매처는 자체 속성만 읽습니다. 그런 이름을 가진 실제 필드는 이전처럼 동작합니다.
- **`SELECT` 별칭을 통한 ClickHouse 인젝션** (Python, JavaScript, Go). 별칭을 백틱으로 감싸면서 안에 있는 백틱만 두 번 썼습니다. ClickHouse는 백틱 식별자 안의 백슬래시 이스케이프도 해석하므로, 닫는 백틱 앞의 백슬래시가 식별자를 열린 채로 두었고 그 뒤의 텍스트가 SQL이 되었습니다. `` m.k as x\, m.'`, (SELECT 1) AS z -- ' ``는 서브쿼리를 실행했습니다. 이제 별칭과 호스트가 준 컬럼 이름에서 백슬래시를 두 번 씁니다. 신뢰할 수 없는 사용자가 컬럼 목록을 작성할 수 있고 ClickHouse SQL을 생성한다면 업그레이드하세요.

새로운 기능:

- **AI 에이전트를 위한 참조** (Python, JavaScript, Go). FlyQL 구문과 오류 코드를 설명하는 짧은 텍스트로, 파서와 같은 소스에서 만들어지며 프롬프트에 넣어 쓸 수 있습니다. 문서 사이트도 이를 `llms.txt`와 `llms-full.txt`로 제공합니다.
- **키 빌더: `format_key(segments)`와 `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). 세그먼트로 키의 텍스트를 만들며, 파서에 필요한 곳에만 따옴표와 이스케이프를 추가하므로 `parse_key(format_key(segments))`는 같은 세그먼트를 돌려줍니다. [세그먼트로 키 만들기](/ko/syntax/nested-keys/#세그먼트로-키-만들기)를 참고하세요.
- **컬럼 목록의 따옴표로 감싼 세그먼트** (Python, JavaScript, Go). 컬럼 이름에는 필터의 키와 같은 따옴표를 쓸 수 있습니다: `labels."my key"`, `data.'a.b'.c as x`. 닫히지 않은 따옴표는 새 errno 19, `invalid column name`을 냅니다.
- **컬럼 목록 `ParserError`의 범위** (Python과 JavaScript에서는 `range`, Go에서는 `Range`). 오류의 위치를 코드 포인트 단위로 알려 주며, 쿼리 파서 오류의 범위와 같은 단위입니다.
- **파싱된 컬럼의 세그먼트 범위** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). 검증기가 이를 사용하므로, 컬럼 이름의 한 세그먼트에 대한 진단은 이름에 따옴표나 비ASCII 문자가 있어도 그 세그먼트를 가리킵니다.
- **Go: `transformers.NewRegistry()`**는 빈 레지스트리를 반환합니다. transformer를 하나도 허용하지 않거나 자체 transformer만 허용하는 호스트를 위한 것입니다. 이제 제로 값 `Registry`도 안전하게 사용할 수 있습니다. [사용자 정의 Transformers](/ko/advanced/custom-transformers/#빈-레지스트리)를 참고하세요.

버그 수정:

- **따옴표로 감싼 키 세그먼트 안의 `|`가 transformer를 시작했습니다.** `'a|b' = 1`과 `parse_key("'a|b'")`가 실패했습니다. 이제 `|`는 세그먼트의 일부입니다.
- **이스케이프된 백슬래시 뒤의 따옴표가 따옴표로 감싼 키를 닫지 못했습니다.** 파서가 `\'`를 이스케이프된 따옴표로 읽었기 때문에 `'a\\' = 1`이 실패했습니다. JavaScript 에디터에도 같은 결함이 있었습니다.
- **기본 `SELECT` 별칭이 따옴표로 감싼 세그먼트 안의 `|`에서 잘렸습니다** (ClickHouse, PostgreSQL, StarRocks). 그래서 `m.'a|b'`와 `m.'a|c'`가 같은 별칭을 받았습니다.
- **SQL 생성기가 숫자가 아닌 텍스트를 배열 인덱스로 받아들였고**, 결과가 언어마다 달랐습니다. JavaScript는 `tags.'1; DROP'`과 `tags.1e3`을 인덱스 1로 읽었고, 아주 긴 숫자는 잘못된 SQL을 만들었습니다. Python은 `1_0`과 다른 문자 체계의 숫자를 받아들였습니다. 세 언어 모두 `tags.-1`을 음수 인덱스로 읽었습니다. 이제 배열 인덱스는 세 언어 모두에서, `WHERE`와 `SELECT` 모두에서 1~9자리의 ASCII 숫자입니다. 그 밖의 텍스트는 모두 오류입니다.
- **JavaScript 생성기가 `constructor`, `toString` 등 `Object.prototype`의 이름을 컬럼으로 읽었습니다.** `SELECT`는 `Object` 같은 SQL을 만들었습니다. 이제 이런 이름은 Python과 Go에서처럼 `SELECT`와 필터에서 `unknown column`을 냅니다.
- **PostgreSQL과 StarRocks: 문자열 값 안의 BEL과 VT 문자가 바뀌었습니다.** 생성기가 이 문자들을 `\a`와 `\v`로 썼습니다. PostgreSQL에는 그런 이스케이프가 없어서 글자 `a`와 `v`로 읽습니다. 이제 이 문자들은 리터럴에 그대로 들어가며, StarRocks에서는 폼 피드도 그렇습니다. `sql_string_literal`에도 같은 수정을 적용했습니다.
- **StarRocks: JSON 문자열 경로의 따옴표로 감싼 세그먼트 안에 있는 `"`가 경로를 바꿨습니다.** `js.'a"."b'`는 키 `a`를 읽은 다음 키 `b`를 읽었습니다. StarRocks JSON 경로의 따옴표 형식에는 큰따옴표를 위한 이스케이프가 없으므로, 이제 그런 세그먼트는 오류입니다.
- **Python: 끝에 줄바꿈이 있는 JSON 키가 키 검사를 통과했습니다** (ClickHouse, StarRocks). 이제 JavaScript와 Go에서처럼 오류입니다.
- **Go, PostgreSQL: `j.007`을 JSON 인덱스 7로 읽었습니다.** 이제 JavaScript와 Python에서처럼 오류입니다. JSON 인덱스는 0으로 시작하는 여러 자리 숫자일 수 없습니다.
- **truthy 검사가 transformer가 반환하는 타입을 무시했습니다** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). `name|len`은 숫자를 문자열과 비교하는 `length(name) != ''`를 만들었고, `message|split('.')`는 배열을 `''`와 비교했습니다. 이제 검사는 마지막 transformer의 출력 타입을 사용합니다. 숫자에는 `!= 0`, 배열에는 `IS NOT NULL`입니다. `not name|len`에도 같은 수정을 적용했습니다.
- **PostgreSQL: 변환된 JSON 값의 비교가 잘못된 타입 가드를 사용했습니다.** `data.x|len > 1`은 `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`을 만들었습니다. 가드가 오른쪽의 숫자에서 나왔기 때문에 조건은 모든 문자열에 대해 거짓이었고, `not (data.x|len > 1)`은 모든 행에 대해 참이었습니다. 이제 가드는 첫 번째 transformer의 입력 타입에서 나오며(`len`은 `'string'`), 변환된 값에는 캐스트가 없습니다.
- **중첩 값과 `null`의 비교가 `= NULL`을 만들었습니다** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). 이는 어떤 행에서도 참이 아닙니다. 이제 `data.x = null`, `tags.k != null`, 그리고 배열 인덱스나 struct 필드에 대한 같은 비교는 null 검사를 만듭니다. 예를 들어 PostgreSQL에서는 `"data"->>'x' IS NULL`, ClickHouse에서는 `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)`입니다. 매처에서처럼 `= null`은 null 값과 누락된 값에 대해 참입니다.
- **매처가 transformer 앞에서 누락된 값을 텍스트로 만들었습니다** (Python, JavaScript, Go). `field`가 없는 레코드에서 Python은 `field|upper = 'NONE'`이 참이었고 JavaScript는 `field|upper = 'NULL'`이 참이었으며, `field|len`은 truthy였습니다. 이제 null이거나 누락된 값에 transformer를 적용하면 SQL에서처럼 null이 됩니다. `field|len`은 거짓이고 `field|upper = null`은 참입니다. 사용자 정의 transformer는 null 값을 받지 않습니다.
- **Go 매처: 네이티브 배열 안으로 들어가는 경로를 누락된 값으로 읽었습니다.** 레코드 `{"arr": ["public", "secret"]}`에서 `arr.0="public"`은 거짓이었고 `not (arr.0="public")`은 참이었습니다. Python, JavaScript, SQL은 반대 결과를 냈습니다. JSON 문자열에서 온 배열은 동작했습니다. 이제 네이티브 `[]any`도 동작합니다.
- **매처가 숫자가 아닌 텍스트를 배열 인덱스로 받아들였습니다.** JavaScript는 `arr.1junk`와 `arr.1e0`을 인덱스 1로 읽었습니다. Python은 부호, 공백, `_`를 받아들였고, Go는 부호를 받아들였습니다. 이제 매처는 SQL 생성기의 규칙인 1~9자리의 ASCII 숫자를 사용합니다. 그 밖의 텍스트는 모두 누락된 값으로 읽습니다.
- **아주 큰 기간이 잘못된 interval을 만들었습니다.** Go에서는 `ago(2635249153387078803w)`가 초로 변환되는 과정에서 오버플로되어 다른 숫자가 되었습니다. Python과 JavaScript는 그 숫자를 SQL에 썼고 데이터베이스가 실패했습니다. 이제 999,999,999보다 큰 기간 숫자는 세 언어 모두에서 파서 오류 `invalid duration value`(errno 73)입니다. `ago(999999999w)`처럼 합계가 999,999,999초보다 큰 기간도 파서 오류(errno 73)입니다. PostgreSQL은 이런 기간에 범위 오류를 냈습니다.
- **JavaScript 에디터: 스키마 검사의 실패가 "문제 없음"으로 표시되었습니다.** 에디터가 예외를 잡고 진단을 하나도 표시하지 않았습니다. 이제 코드 `invalid_ast`를 가진 오류 진단 하나를 표시합니다.

동작 변경:

- **쿼리 하나의 조건은 최대 512개입니다.** 그보다 많은 쿼리는 errno 79를 냅니다. 호스트는 `Parser` 인스턴스에서 제한을 바꿀 수 있습니다(`max_conditions`, `maxConditions`, `MaxConditions`). 0 이하의 값은 제한을 없앱니다. 한 키에 값이 많다면 리스트(`id in [1, 2, 3]`)를 사용하세요. 리스트는 조건 하나입니다. [파서 제한](/ko/advanced/errors/#파서-제한)을 참고하세요.
- **기간은 최대 999,999,999초입니다**(약 31년). 이는 `ago()` 호출 하나의 합계에 대한 제한입니다. 각 단위의 숫자도 최대 999,999,999입니다. Python과 JavaScript의 `Duration`은 정수가 아닌 값, 그보다 큰 값, 알 수 없는 단위에 오류를 발생시킵니다.
- **이름이 없는 키는 파서 오류입니다**: `|upper = 1`, `|n in [1]`.
- **JavaScript 컬럼 목록 파서의 위치**가 이제 코드 포인트 오프셋입니다. Python, Go와 같은 단위입니다. 이모지처럼 기본 다국어 평면 밖에 있는 문자가 없는 입력에서는 달라지는 것이 없습니다.
- **파싱된 컬럼의 `name`은 소스 텍스트입니다.** 따옴표나 이스케이프가 있는 이름은 이를 그대로 유지하며(`labels."my key"`), `segments`에는 디코딩된 값이 들어 있습니다. 따옴표 없는 이름은 바뀌지 않습니다.

## 2026.11.27
버전: **2.0.0**

세 구현을 검토하면서 찾은 보안 수정 여섯 건, SQL 생성기의 중첩 컬럼, 모든 언어에서 어떤 문자 체계의 글자든 쓸 수 있는 따옴표 없는 이름, 그리고 Go 파서의 유니코드 수정을 담았습니다. JavaScript 매처의 변경 두 건이 기존 코드를 깨뜨릴 수 있고 Go 모듈의 import 경로가 새로 바뀌었으므로 메이저 버전입니다. 아래의 동작 변경을 참고하세요.

보안 수정:

- **`split()` 구분자를 통한 PostgreSQL 인젝션** (Python, JavaScript, Go). 구분자를 일반 `'...'` 리터럴 안에서 `\'`로 이스케이프했습니다. PostgreSQL은 `E'...'` 리터럴 안에서만 백슬래시 이스케이프를 해석하므로, 따옴표가 문자열을 닫고 구분자의 나머지가 SQL이 되었습니다. `message|split("'))) OR TRUE --") has "x"`는 필터를 둘러싼 조건을 무력화했습니다. 이제 구분자는 방언을 인식하는 하나의 인코더를 거치며, 값에 이스케이프가 필요하면 PostgreSQL에는 `E'...'`를 출력합니다. 생성된 조각을 괄호로 감싸는 것으로는 이를 막지 못했습니다.
- **따옴표로 감싼 struct 경로 세그먼트를 통한 StarRocks 인젝션** (Python, JavaScript, Go). `STRUCT` 경로의 필드를 이스케이프 없이 백틱 안에 이어 붙였기 때문에, 따옴표로 감싼 세그먼트 안의 백틱이 식별자를 닫았습니다: `` profile."role` = 0) OR TRUE -- " = 0 ``. 이제 각 필드를 따로 따옴표 처리하고 안에 있는 백틱은 두 번 씁니다. 모든 연산자와 `SELECT`에 적용됩니다.
- **JavaScript `LIKE` / `ILIKE`가 이벤트 루프를 막을 수 있었습니다.** 매처가 패턴을 `RegExp`로 컴파일했고, `%` 와일드카드가 많은 패턴은 41자 값에서도 한계 없이 백트래킹했습니다. 이제 `LIKE`에는 백트래킹을 하지 않는 자체 매처가 있습니다. 이 매처는 패턴을 `%`마다 나누고 나뉜 부분을 왼쪽에서 오른쪽으로 차례로 검색하므로, 작업량은 값의 길이와 패턴의 길이를 더한 것에 선형으로 비례합니다. 100 KB 값에 100 KB 패턴을 매칭하는 데 몇 밀리초가 걸립니다. 한 가지 종류의 패턴은 작업이 더 필요할 수 있으며, 새 작업량 제한이 이를 멈춥니다. 아래의 `maxLikeSteps`를 참고하세요. 결과는 `ILIKE`의 대소문자 규칙을 포함해 이전과 같습니다.
- **Go 파서가 문자마다 토큰을 복사했습니다.** 긴 리터럴, 키, 리스트 값, 파라미터 이름, transformer 인수가 있으면 파서가 그 길이의 제곱에 비례하는 메모리를 할당했습니다(40,000바이트 리터럴에 874 MB). 이제 파서는 각 토큰을 버퍼에 모으며, 같은 리터럴에 12 MB를 할당합니다. Go 컬럼 목록 파서에도 컬럼 이름, 별칭, transformer 또는 renderer 이름, 그리고 그 인수에 같은 결함이 있었고(40,000바이트 별칭에 822 MB), 같은 방법으로 수정했습니다.
- **Python 파서가 긴 토큰에서 길이의 제곱에 비례하는 작업을 했습니다.** 쿼리 파서, 키 파서, 컬럼 목록 파서가 문자를 하나씩 문자열 속성에 덧붙였는데, CPython은 그때마다 문자열 전체를 복사합니다. 400,000자 값은 파싱에 4.4초가 걸렸고, 1.6 MB 값은 1분이 넘게 걸렸습니다. 이제 파서는 각 토큰을 리스트에 모으며, 400,000자 값에 0.35초가 걸립니다.
- **JavaScript regex(`~`, `!~`)가 이벤트 루프를 막을 수 있었습니다.** 매처가 내장 `RegExp`를 사용했는데, 이 엔진은 백트래킹을 합니다. `(a+)+$` 같은 패턴은 41자 값에서 끝나지 않았습니다. 이제 매처에는 기본 regex 엔진이 없습니다. 호스트가 새 `regexEngine` 옵션으로 엔진을 선택하며, `RegExp`로 조용히 대체되는 일은 없습니다. 아래의 동작 변경을 참고하세요.

신뢰할 수 없는 사용자가 쿼리를 작성할 수 있는 환경에서, PostgreSQL SQL을 생성하면서 `split` transformer를 사용할 수 있거나, `STRUCT` 컬럼이 있는 스키마로 StarRocks SQL을 생성하거나, JavaScript 매처를 사용하거나, Go 또는 Python에서 쿼리나 컬럼 목록을 길이 제한 없이 파싱한다면 업그레이드하세요.

새로운 기능:

- **SQL 생성기의 중첩 컬럼** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). 생성기 컬럼은 자식을 가질 수 있으며, 각 자식은 자체 타입, SQL 표현식, 허용 값을 가집니다. 이때 `subject.kind` 같은 키는 `WHERE`, `SELECT`, 그리고 값 쪽의 컬럼 참조에서 컬럼 `subject`의 자식 `kind`로 해석됩니다. 이전에는 생성기가 첫 번째 키 세그먼트만으로 컬럼을 찾았고, 나머지 세그먼트는 모두 그 컬럼 안의 경로로 읽었습니다. 스키마 브리지는 자식을 검증기와 에디터에 전달합니다. 평면 컬럼은 이전과 같이 동작합니다. [중첩 컬럼](/ko/sql/#중첩-컬럼)을 참고하세요.
- **`to_flyql_schema(columns)`** 함수를 세 Python 방언 패키지(`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`)에 추가했습니다. 문서에는 이 함수가 나와 있었지만 Python에는 없었습니다. Go와 JavaScript에는 있었습니다.
- **모든 언어에서, 어떤 문자 체계의 글자와 숫자든 따옴표 없는 이름에 쓸 수 있습니다.** Python과 Go는 이미 `имя = 'алиса'`를 받아들였지만 JavaScript는 ASCII만 받아들여서, 백엔드가 실행하는 쿼리를 에디터가 오류로 표시했습니다. 이제 JavaScript 쿼리 파서, 컬럼 목록 파서, 검증기, 에디터가 같은 규칙을 사용합니다. 어떤 문자 체계든 글자 또는 10진 숫자, 그리고 `_`, `-`, `:`, `/`, `@`입니다. 그 밖의 문자는 이전처럼 따옴표가 필요합니다. [키 이름에 쓸 수 있는 문자](/ko/syntax/nested-keys/#키-이름에-쓸-수-있는-문자)를 참고하세요.
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go). transformers 패키지에서 export됩니다. 사용자 정의 transformer는 SQL에 넣는 문자열 인수마다 이 함수를 사용해야 합니다. [사용자 정의 Transformers](/ko/advanced/custom-transformers/#보안)를 참고하세요.
- **`quoteIdentifier(name)`** 함수를 `flyql/generators/starrocks`에서 export합니다 (JavaScript).
- **`match()`와 `Evaluator`의 `regexEngine` 옵션** (JavaScript). `re2js` 패키지의 `RE2JS` 같은 RE2 구현(권장: 선형 시간에 동작하며, Python과 Go 매처와 같은 regex 방언입니다), 팩토리 함수, 또는 `'native'`를 받습니다. FlyQL은 RE2 패키지에 의존하지 않습니다. [JavaScript Regex 엔진](/ko/syntax/pattern-matching/#javascript-regex-엔진)을 참고하세요.
- **`match()`와 `Evaluator`의 `maxLikeSteps` 옵션** (JavaScript), 그리고 export된 상수 `DEFAULT_MAX_LIKE_STEPS` (10,000,000). `like` / `ilike` 비교 하나에 적용되는 작업량 제한입니다. 0 이하의 값은 제한을 없앱니다. [JavaScript LIKE 작업량 제한](/ko/syntax/pattern-matching/#javascript-like-작업량-제한)을 참고하세요.

버그 수정:

- **Go가 키 안의 비ASCII 문자를 깨뜨렸습니다.** 키 파서가 멀티바이트 문자의 각 바이트를 별개의 문자로 바꿔서, `msg."é"`의 세그먼트가 `Ã©`가 되었습니다. 키 세그먼트, 이스케이프된 문자, transformer 인수가 영향을 받습니다. Go 컬럼 목록 파서에도 별칭과 transformer 인수에 같은 결함이 있었고(`message as имя`가 `ÐÐÑ`가 됨), 일부 비ASCII 컬럼 이름을 거부했습니다.
- **비ASCII 문자가 있는 키 안의 범위.** Go에서는 비ASCII 문자 뒤에 오는 키 세그먼트와 transformer의 범위가 코드 포인트 오프셋에 바이트 오프셋을 더한 값이어서, 진단이 실제보다 오른쪽을 가리켰습니다. JavaScript에도 이모지처럼 기본 다국어 평면 밖에 있는 문자에 대해 같은 결함이 있었습니다. 이제 모든 범위는 코드 포인트 오프셋입니다.
- **Python과 Go의 ClickHouse 생성기가 비ASCII 컬럼 이름을 따옴표 없이 출력했습니다.** ClickHouse는 이를 거부합니다. 이제 JavaScript 생성기가 이미 하던 것처럼 이름을 백틱으로 감쌉니다.
- **검증기가 값 쪽의 비ASCII 컬럼 참조에 `invalid_column_value`를 보고했습니다** (예: `name = имя`). 이제 이 검사는 파서와 같은 글자를 받아들입니다.
- **Python이 아주 긴 숫자에 `ValueError`를 발생시켰습니다.** `$1` 같은 위치 파라미터나 `ago(1h)` 같은 기간에 4,300자리가 넘는 숫자가 있으면 `parse()`가 CPython의 정수 변환 제한에서 나오는 `ValueError`를 발생시켰는데, 이는 FlyQL 오류가 아닙니다. 이제 긴 파라미터 인덱스는 파싱되고, 긴 기간 숫자는 파서 오류 `invalid duration value`를 냅니다.
- **JavaScript 에디터:** 비ASCII 이름을 가진 컬럼의 하위 항목을 입력하는 도중(`данные.го`)에 더 이상 알 수 없는 컬럼으로 표시하지 않습니다.

동작 변경:

- **Go: 모듈 경로가 이제 `github.com/iamtelescope/flyql/golang/v2`입니다.** Go는 버전 2 모듈의 경로에 `/v2` 접미사를 요구합니다. `go get github.com/iamtelescope/flyql/golang/v2`를 실행하고 모든 import에 `/v2`를 추가하세요. 예: `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. 패키지 이름과 API는 바뀌지 않습니다.
- **JavaScript 매처: `~`와 `!~`에는 `regexEngine`이 필요합니다.** 이 옵션이 없으면 새 코드 `regex_engine_missing`을 가진 `FlyqlError`를 던집니다. 이전 동작을 유지하려면 `{ regexEngine: 'native' }`를 전달하세요. 사용자에게서 온 패턴을 안전하게 다루려면 RE2 엔진을 전달하세요. RE2는 Python과 Go처럼 역참조나 전방 탐색이 들어간 패턴을 거부합니다. `like`와 `ilike`를 포함한 다른 모든 연산자는 영향을 받지 않습니다.
- **JavaScript 매처: `like`와 `ilike`에 작업량 제한이 있습니다.** `%a_b%`처럼 두 `%` 사이에서 리터럴 텍스트와 `_`가 섞인 패턴 부분은, 그 텍스트가 값 안에 여러 번 나타나면 선형보다 많은 작업이 필요할 수 있습니다. 그런 검색 하나에서 문자 비교가 10,000,000번을 넘으면 매처는 새 코드 `like_work_limit_exceeded`를 가진 `FlyqlError`를 던집니다. 일반적인 패턴과 값은 이 제한에 가까이 가지 않으며, 그런 부분이 없는 패턴에는 제한이 적용되지 않습니다. 제한을 없애려면 `{ maxLikeSteps: 0 }`을 전달하세요.
- **Go 컬럼 목록 파서의 위치**가 이제 코드 포인트 오프셋입니다. 쿼리 파서와 같은 단위입니다. ASCII 입력에서는 달라지는 것이 없습니다. 비ASCII 입력에서는 오류 위치와 범위가 바이트 오프셋에서 바뀝니다.
- **Go와 Python:** 파서는 키와 값 사이 연산자를 최대 64자까지만 보관합니다. 그보다 긴 연산자 문자 연속은 원래도 오류였으며, 이제 `unknown operator` 메시지는 앞의 64자를 보여 줍니다.
- **수정된 경우에 생성되는 SQL**이 바뀝니다. PostgreSQL에서 따옴표나 백슬래시가 들어간 `split` 구분자, StarRocks에서 백틱이 들어간 struct 필드 이름, Python과 Go의 ClickHouse에서 비ASCII 컬럼 이름이 해당합니다.

문서:

- [사용자 정의 Transformers](/ko/advanced/custom-transformers/#보안)에는 transformer의 SQL 메서드가 사용자 입력을 절대 받지 않는다고 적혀 있었습니다. 이는 잘못된 설명이었습니다. 인수는 쿼리 텍스트에서 옵니다. 이제 이 섹션은 인수를 인코딩하는 방법을 설명합니다.
- 새 섹션: [키 이름에 쓸 수 있는 문자](/ko/syntax/nested-keys/#키-이름에-쓸-수-있는-문자), [StarRocks](/ko/sql/starrocks/#struct-컬럼)의 struct 컬럼, [ClickHouse](/ko/sql/clickhouse/)의 식별자 따옴표 처리.
- [패턴 매칭](/ko/syntax/pattern-matching/)과 보안 정책에 JavaScript `LIKE` 매처, 그 작업량 제한, regex 엔진 옵션을 설명했습니다.
- 문서가 코드와 맞지 않던 부분을 바로잡았습니다. [사용자 정의 Transformers](/ko/advanced/custom-transformers/)는 존재하지 않는 `TransformerType`을 사용했습니다. 타입은 `Type`이고, transformer에는 `description` 멤버가 있으며, 이제 Go 예제가 컴파일됩니다. [컬럼 타입](/ko/advanced/column-types/)은 `DateTime`을 포함해 13개의 값을 나열합니다. 에디터 `debounceMs`의 기본값은 150 ms입니다. [AST](/ko/advanced/ast/)의 리스트 예제는 `valuesTypes`를 보여 줍니다.

## 2026.08.25
버전: **1.4.0**

호스트 오버레이 안에 들어간 에디터를 위해, 제안 패널이 페이지 어디에 놓일지 제어할 수 있게 했습니다.

새로운 기능:

- **`--flyql-panel-z-index`** (기본값 `100`). 패널의 쌓임 위치가 고정값이라, 오버레이가 더 위에 있는 호스트는 `.flyql-panel`에 직접 규칙을 써야만 충돌을 해결할 수 있었습니다. 드로어와 모달은 보통 100보다 훨씬 위에 있어, 에디터는 계속 동작하는데도 패널이 완전히 가려졌습니다. 쿼리는 여전히 파싱되고 제안도 계산되었지만 아무것도 보이지 않았습니다.
- **`FlyqlEditor`와 `FlyqlColumns`의 `panelContainer` prop** (기본값 `body`, 두 패키지 모두). 선택자나 엘리먼트를 받아 `document.body` 대신 그곳으로 패널을 포털하고 해당 요소의 쌓임 맥락을 물려받으므로 z-index 계산이 필요 없습니다. 해결할 수 없는 대상은 `body`로 되돌아가며, 패널이 열릴 때마다 다시 해석하므로 에디터보다 늦게 마운트된 오버레이도 잡힙니다.
- **포털된 노드의 `data-flyql-panel` 속성**. 바깥쪽 `mousedown`으로 오버레이를 닫는 호스트가 내부 클래스 이름에 의존하지 않고 패널을 식별할 수 있습니다. `panelContainer`를 지정하면 패널이 오버레이의 자손이 되므로 그 확인 자체가 필요 없습니다.

기존 사용자에게는 달라지는 것이 없습니다. 패널은 여전히 `document.body`로 포털되고 쌓임 값도 100 그대로입니다.

## 2026.08.25
버전: **1.3.0**

에디터를 호스트 디자인 시스템에 넣기 위한 훅입니다. 한 줄 모드, 지우기 버튼, 그리고 그동안 코드에 고정돼 있던 박스 수치를 추가했습니다.

새로운 기능:

- **`FlyqlEditor`와 `FlyqlColumns`의 `multiline` prop** (기본값 `true`, 두 패키지 모두). `false`이면 필드가 한 줄로 유지됩니다. Shift+Enter는 줄바꿈을 넣지 않고, 붙여넣기·드롭·IME로 들어온 줄바꿈은 공백이 되며, 긴 쿼리는 줄바꿈 대신 가로로 스크롤됩니다.
- **`hasClear`와 `clearButtonLabel` prop** (기본값 `false`와 `'Clear'`). 값이 있을 때만 끝쪽에 나타나는 지우기 버튼입니다. 클릭하면 일반적인 값 변경 경로로 필드가 비워지고 — 제안 패널이 닫히고 진단도 직접 지웠을 때와 똑같이 사라집니다 — 포커스가 입력으로 돌아갑니다.
- **새 테마 변수** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight`, `--flyql-border-hover`. 모서리 반경, 세로 패딩, 라벨 굵기, 호버 테두리를 다룹니다. 모두 현재 값이 기본이라 호스트가 지정하기 전에는 아무것도 달라지지 않습니다. [테마](/ko/editor/theming/)를 참고하세요.

버그 수정:

- **앞쪽 여백이 스크롤과 함께 사라지지 않습니다.** 입력의 `padding-inline-start`에 있었는데, 가로 스크롤 상자의 패딩은 스크롤 위치 0에서만 존재하므로 스크롤된 쿼리가 라벨 아래로 파고들었습니다. 이제 좌우 여백은 스크롤되지 않는 `.flyql-<root>__container`가 가집니다.
- **끝까지 스크롤했을 때 하이라이트 오버레이가 더 이상 캐럿보다 뒤처지지 않습니다.** 오버레이의 `width: 100%`가 `right` 오프셋을 덮어써서(절대 위치 상자에서는 width가 `right`보다 우선합니다) 두 텍스트 레이어의 스크롤 범위가 서로 달랐습니다.
- **`Home`과 `End`가 화면도 함께 움직입니다.** 둘 다 `preventDefault()` 뒤에 선택을 지정하기 때문에 브라우저의 scroll-into-view가 동작하지 않았고, 스크롤되는 쿼리에서는 캐럿이 화면 밖으로 나가 키 입력이 아무 반응 없는 것처럼 보였습니다.

문서:

- `submit` 이벤트와 키보드 표에 Shift+Enter로 적혀 있었지만, 컴포넌트는 처음부터 Ctrl/Cmd+Enter에서 발생시켰습니다. 11개 로케일 모두에서 수정하고 Shift+Enter의 실제 동작도 함께 적었습니다.

`.flyql-<root>__input`의 패딩을 직접 덮어쓰는 호스트는 확인이 필요합니다. 렌더링 결과는 같지만 가로 패딩이 컨테이너로 옮겨졌습니다.

## 2026.08.23
버전: **1.2.0**

에디터 컴포넌트에 기존 아이콘 옆, 필드 왼쪽 슬롯에 놓이는 텍스트 라벨이 추가되었습니다. [에디터 컴포넌트](/ko/editor/#라벨과-아이콘)를 참고하세요.

새로운 기능:

- **`FlyqlEditor`와 `FlyqlColumns`의 `label` prop** (Vue와 React 패키지 모두). 라벨은 필드 안, 쿼리 텍스트 앞에 렌더링됩니다. 너무 긴 라벨은 입력을 좁히는 대신 필드 너비의 절반에서 말줄임표로 잘립니다. 클릭하면 입력에 포커스가 가고, 텍스트 라벨은 입력의 접근성 이름이 됩니다. Vue에서는 더 풍부한 내용을 위한 `label` 슬롯도 제공합니다.
- **Vue에서 `icon`이 이제 prop입니다** (이전에는 슬롯 전용). 문자열(텍스트로 렌더링), 컴포넌트, 또는 내장 아이콘을 없애는 `false`를 받습니다. `icon` 슬롯은 여전히 prop보다 우선합니다. React에서는 기존 `icon` 렌더 prop도 `false`를 받습니다.

동작 변경:

- **아이콘과 라벨이 새로운 flex 접두 요소를 공유합니다.** `.flyql-<root>__icon`은 더 이상 absolute로 배치되지 않고 `.flyql-<root>__prefix` 안에 있으며, 입력의 왼쪽 패딩도 아이콘 자리를 비워 두지 않습니다. 아이콘을 직접 배치하던 스타일시트는 수정이 필요합니다. `--flyql-*` 변수만 바꾸는 오버라이드는 영향을 받지 않습니다.
- **`--flyql-code-font-family` 기본값이 실제 폰트 스택이 되었습니다** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`. 기존의 단순한 `monospace`는 브라우저마다 다른 폰트로 해석되어(macOS Chrome에서는 Menlo, Safari에서는 Courier) 아이콘과 라벨이 맞추는 기준 메트릭이 달라졌습니다. 이전 동작을 유지하려면 변수를 명시적으로 지정하세요.
- **내장 돋보기 아이콘을 viewBox 기준 1단위 아래로 옮겼습니다.** 고리와 손잡이 전체가 아니라 고리가 텍스트에 맞춰 중앙에 오도록 했습니다.

새 테마 변수 — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset`, `--flyql-label-offset` — 는 라벨 색상, 입력 줄 상자, 아이콘·라벨·텍스트 사이 간격, 두 가지 시각 보정을 제어합니다. [테마](/ko/editor/theming/)를 참고하세요.

## 2026.08.14
버전: **1.1.1**

버그 수정:

- **PostgreSQL 생성기의 JSON 경로 불리언 비교.** JSON 경로에 대한 따옴표 없는 불리언 리터럴(`jsonb_column.enabled = true`)이 기본 텍스트 비교로 처리되어 잘못된 SQL(`text = boolean`)을 생성했고, 따옴표로 감싼 불리언(`= 'true'`)은 `jsonb_typeof = 'string'` 가드로 보호되어 JSON 불리언과는 조용히 아무것도 일치하지 않았습니다. 이제 따옴표 없는 불리언은 숫자 처리와 동일하게 `jsonb_typeof(...) = 'boolean'` 가드와 `::boolean` 캐스트를 생성합니다 (Go, Python, JavaScript 공통).

## 2026.08.12
버전: **1.1.0**

컬럼의 `values` 허용 목록이 이제 SQL 생성기, 메모리 내 매처, 검증기 전반에서 일관되게 — 그리고 의미가 있는 곳에서만 — 적용됩니다. 전체 의미론은 [값 허용 목록](/ko/syntax/values/#값-허용-목록)을 참고하세요.

동작 변경:

- **`in` / `not in` 리스트가 허용 목록을 기준으로 검증됩니다.** 허용 목록이 있는 컬럼의 각 리스트 요소는 SQL 생성 중에 검사되며, 허용 목록에 없는 요소는 이제 조용히 0개의 행과 일치하는 대신 `unknown value`로 실패합니다. null 요소와 컬럼 참조는 예외입니다. 이전에 오타가 있는 리스트 요소로 SQL을 생성하던 쿼리는 이제 거부됩니다.
- **메모리 내 매처가 허용 목록을 적용합니다.** 컬럼이 `values`를 선언한 스키마로 평가할 때, 허용 목록에 없는 `=` / `!=` 값이나 `in` 리스트 요소는 `unknown value`를 발생시킵니다 (이전에는 생성기와 달리 조용히 평가되어 동작 일치가 깨져 있었습니다). 스키마 없는 평가는 변경되지 않았습니다.
- **새 검증기 진단 `value_not_allowed`.** 이제 `diagnose()`는 동등 비교 값이나 in 리스트 요소가 컬럼의 허용 목록을 벗어나면 위치 정보가 포함된 오류를 내보냅니다. 방언-코어 스키마 브리지(`ToFlyQLSchema` / `toFlyQLSchema`)가 이제 `values`를 전달하므로, 브리지된 스키마도 이 진단에 참여합니다.

특정 컬럼에 대한 적용을 해제하려면 스키마에서 해당 컬럼의 `values` 목록을 제거하세요.

버그 수정:

- **허용 목록이 있는 컬럼에서 `= null`이 동작합니다.** null은 도메인 값이 아니라 존재 여부 술어입니다: `values` 허용 목록이 있는 컬럼에 대한 `col = null` / `col != null`은 이제 `unknown value`로 실패하는 대신 `IS NULL` / `IS NOT NULL`을 생성합니다.
- **패턴은 더 이상 허용 목록으로 검사되지 않습니다.** 허용 목록이 있는 컬럼의 `like` / `ilike` / `~` / `!~` 패턴은 정상적으로 생성됩니다. 이전에는 허용 목록에 문자 그대로 존재하지 않는 패턴이 모두 거부되어 이런 컬럼에서 패턴 매칭이 불가능했습니다.
- **Go PostgreSQL 생성기가 허용 목록 검사 전에 RHS 컬럼 참조를 해석합니다.** 허용 목록이 있는 컬럼에 대한 `col = other_column`은 이제 모든 생성기에서 컬럼-컬럼 비교를 생성합니다. 이전에는 ClickHouse와 StarRocks는 이를 허용했지만 Go PostgreSQL 생성기는 `unknown value`로 거부했습니다.

문서:

- 새 [값 허용 목록](/ko/syntax/values/#값-허용-목록) 섹션과 3치 논리에 대한 [NOT IN과 SQL NULL](/ko/syntax/lists/#not-in과-sql-null) 노트가 11개 로케일 전체에 추가되었습니다.

## 2026.07.21
버전: **1.0.2**

버그 수정:

- **비ASCII 입력에 대한 일관된 문자 오프셋.** 이제 파서는 세 언어 모두에서 입력을 유니코드 코드 포인트 단위로 스캔하므로 (Go는 `[]rune`으로, JavaScript는 `Array.from(text)`로 스캔), `Range` 오프셋이 바이트나 UTF-16 폭과 무관하게 문자당 한 단계씩 증가합니다. 이전에는 키릴 문자를 비롯한 멀티바이트/astral 문자가 Go, JavaScript, Python 구현 간에 오프셋 불일치를 일으켰습니다.
- **`tokenize()`의 코드 포인트 토큰 오프셋.** 이제 `tokenize()`는 모든 언어에서 `start`/`end`를 유니코드 코드 포인트 오프셋으로 보고하며, 모든 입력에 대해 Python, Go, JavaScript에서 동일합니다. 이전에는 비ASCII(및 astral) 문자에 대해 Go는 바이트 폭 토큰 범위를, JavaScript는 UTF-16 코드 유닛 범위를 내보내 간격 없는 오프셋 불변식이 깨졌습니다.
- **유효한 PostgreSQL 문자열 이스케이프.** 이제 PostgreSQL 생성기는 따옴표나 줄바꿈 같은 백슬래시 이스케이프를 포함하는 값에 대해 이스케이프 문자열 리터럴(`E'...'`)을 내보냅니다. 일반 `'...'` 리터럴은 `standard_conforming_strings`(기본값)에서 백슬래시를 문자 그대로 처리하므로 잘못된 SQL이 생성될 수 있었습니다. 이스케이프가 필요 없는 값은 여전히 일반 `'...'`로 렌더링됩니다.

## 2026.05.08
버전: **1.0.0**

최초 공개 릴리스.
