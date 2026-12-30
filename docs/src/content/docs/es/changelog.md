---
title: Registro de cambios
---

## 2026.12.30
Versión: **3.0.0**

Parámetros para paneles: listas completas, nombres entre llaves, plantillas en strings entre comillas, columnas como valores, un valor para "sin filtro" y parámetros en listas de columnas. El editor autocompleta y comprueba los nombres. Algunas consultas que antes se aceptaban son ahora errores; el caso más importante es una palabra sin comillas que no es una columna. Consulta los cambios de comportamiento más abajo.

Nuevas funcionalidades:

- **Literales de fecha sin comillas** (Python, JavaScript, Go): `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. El tipo de literal es `date`, y el resultado es el mismo que con el texto entre comillas. Antes, un valor así era una referencia a columna y el validador daba un error. El editor y `highlight()` muestran una fecha con la clase `flyql-date`, y su color es `--flyql-date-color`. Consulta [Fechas](/es/syntax/dates/).
- **Un parámetro como lista completa** (Python, JavaScript, Go): `status in $codes` y `status not in $codes`. El valor es una lista, y el resultado es el mismo que con una lista literal. Consulta [Parámetros](/es/syntax/parameters/#listas-completas).
- **Llaves: `${name}`** es lo mismo que `$name`. Una llave que no se cierra da el nuevo errno 80, `unclosed parameter brace`.
- **Enumerar los parámetros de una consulta**: `parameters(node)` en Python y JavaScript, `Parameters(node)` en Go. El resultado contiene el nombre, la ubicación y el rango de cada uso, por ejemplo para mostrar un campo de entrada para cada parámetro.
- **Una opción que acepta valores que la consulta no usa**: `allow_unused` en Python, `allowUnused` en JavaScript, `AllowUnused` en Go. Por defecto es un error, como antes. En Go, las opciones están en la nueva función `BindParamsWithOptions`.
- **Plantillas en strings entre comillas** con la opción `interpolate`: `host like '${env}-%'`. El valor se escapa según el operador, así que siempre es texto en una expresión regular y en un patrón de `like`. Un modificador escribe el valor a su propia manera, por ejemplo `${hosts:csv}` después de que el anfitrión registre un modificador llamado `csv`; `raw` es el único modificador integrado. Por defecto, un string entre comillas sigue siendo texto. Consulta [Plantillas en strings](/es/syntax/parameters/#plantillas-en-strings).
- **`ColumnRef`**: un valor de parámetro que es el nombre de una columna. `price > $limit` con `ColumnRef("min_price")` compara dos columnas. Un valor de tipo string es siempre un string.
- **`Unset`**: un valor de parámetro que indica "sin filtro". La condición se elimina, como si la consulta no la tuviera, también con `!=`, `not in` y `not`. Consulta [Unset](/es/syntax/parameters/#unset).
- **Parámetros en listas de columnas**: `tags|split($sep)`, `host as h|href($base)`. El paquete de columnas tiene sus propios `parameters` y `bindParams` (`bind_params`, `BindParams`), con las mismas opciones. Los nuevos errnos son 20 y 21.
- **Diagnóstico del validador `unknown_parameter`** (Python, JavaScript, Go), severidad `warning`, para un parámetro que el anfitrión no define. La comprobación se ejecuta solo cuando el anfitrión da la lista de nombres a `diagnose`: `parameters` en Python y JavaScript, `Parameters` en Go.
- **Editor**: autocompletado de nombres de parámetros después de `$` y `${`, también en listas y en los argumentos de funciones, transformers y renderers. La nueva opción `interpolate` añade autocompletado, resaltado y diagnósticos de `${name}` en strings entre comillas, y `modifiers` da los nombres que van después de `${name:`. Los componentes de Vue y React tienen las props `parameters`, `interpolate` y `modifiers`. `highlight()` y `tokenize()` también aceptan `interpolate`.

Correcciones de errores:

- **`not (not a = 1)` se leía como `not a = 1`** (Python, JavaScript, Go), y el filtro encontraba las filas contrarias. Ahora es lo mismo que `a = 1`.
- **ClickHouse: una fecha y hora con `Z` o un desplazamiento daba un error de la base de datos** en una columna `DateTime` o `DateTime64`, también entre comillas. Ahora los generadores escriben `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`.
- **Un parámetro en el argumento de un transformer no se asociaba** (Python, JavaScript, Go). `tags|split($sep)` dividía por el texto `$sep`, y `bindParams` daba el error `unused parameter: sep`.
- **`diagnose` daba `value_not_allowed` para un parámetro** en una columna con una lista de valores permitidos `values`.
- **Los generadores rechazaban una lista con solo referencias a columnas** en una columna que no es de texto: `count in [status]` daba un error de incompatibilidad de tipos.
- **Go y JavaScript: el rango de un elemento entre comillas de una lista no incluía sus comillas.** Ahora las incluye, como en Python.
- **Go aceptaba `$00` como parámetro posicional.** Ahora es un error, como en Python y JavaScript.
- **Un error en una clave se perdía antes de `)`** (Python, JavaScript, Go): `(a||upper = 1)` se leía como una condición con una clave vacía. Ahora es un error.
- **El matcher y `diagnose` no comprobaban la lista `values` de una columna anidada** (Python, JavaScript, Go). `user.role = 'bad'` ahora es un error, como en los generadores SQL.
- **El matcher daba un resultado incorrecto para una columna de fecha y una lista con una columna** (Python, JavaScript, Go): `day in [other_day]` no encontraba fechas iguales, y `not in` sí.
- **Go aceptaba un parámetro posicional con un número muy grande**, y Python daba un `ValueError` con miles de dígitos. Ahora ambos dan `unbound parameter: $1`, como JavaScript.
- **Una ruta con miles de segmentos necesitaba un tiempo cuadrático** en los generadores SQL y, en el matcher, en el lado derecho de una comparación (Python, JavaScript, Go). Ahora el tiempo es lineal.
- **Una cadena de conversiones generaba un SQL muy grande** (Python, JavaScript, Go). `a|float|float|float|float|float|float = 0` daba 353 KB de SQL para PostgreSQL. Una cadena cuyo SQL contiene la columna más de `100` veces ahora es un error, igual que los transformadores que generan más de `1000000` caracteres de SQL en una sentencia.
- **Go: un valor `*big.Int` daba un error en los generadores SQL**, y un null en una lista `[]*big.Int` detenía el programa. Ahora ambos funcionan.
- **Go: la memoria de los generadores SQL crecía con el cuadrado de la longitud del filtro.** Ahora el crecimiento es lineal.
- **Un esquema serializado perdía las mayúsculas de los nombres de columnas anidadas** (Python, JavaScript, Go): `Name` pasaba a ser `name`.
- **Editor: el autocompletado después de `a = $` no mostraba los parámetros, y `getQueryStatus()` indicaba que `a = $x` no está completa.**

Cambios de comportamiento:

- **Un valor sin comillas que no es una columna del esquema es ahora el error `unknown column`** en los generadores SQL y en el matcher con un esquema (Python, JavaScript, Go). Antes se convertía en un string sin ninguna advertencia: `level = error` era lo mismo que `level = 'error'`. Lo mismo ocurre con un patrón sin comillas: `host like web%`. Pon un valor así entre comillas. Un matcher sin esquema no cambia.
- **En un matcher con un esquema, una columna del lado derecho que el registro no tiene es null**, y una comparación con ella no encuentra nada, como en SQL. Antes, el nombre de la columna se usaba como un string. Un `not` delante de esa comparación la hace verdadera.
- **Un `$` sin comillas en el argumento de un transformer o de un renderer inicia un parámetro.** `split($)` es ahora un error, y `split($x)` necesita un valor. Pon el texto entre comillas: `split('$')`.
- **Componentes de Vue y React: el valor por defecto de `parameters` es `null`, no un array vacío.** Un array vacío significa ahora que no se conoce ningún nombre, así que cada parámetro recibe una advertencia.
- **El tipo de valor de una fecha sin comillas en el AST es ahora `date`, no `column`.** Un programa que lee el AST debe conocer este nuevo tipo.
- **El nombre de un parámetro solo tiene letras ASCII, dígitos ASCII y `_`**, ahora también en Python y Go. Antes, ambos aceptaban letras de cualquier alfabeto, como `$имя`. Un nombre así ahora da el error `invalid character in parameter name`, errno 5, como en JavaScript.
- **Un bind tiene límites** (Python, JavaScript, Go): `100000` elementos en los parámetros de lista y `10000000` caracteres en los strings de los valores. Un valor cuenta cada vez que la consulta lo usa.
- **Los nombres de columnas del esquema ahora distinguen mayúsculas y minúsculas** (Python, JavaScript, Go), como siempre ha sido en los generadores SQL. `Host` y `host` son columnas diferentes, también en columnas anidadas. Si el esquema solo tiene `host`, `Host = 'x'` ahora da `unknown column` en `diagnose` y en el editor. Antes, dos nombres que solo se diferencian en mayúsculas y minúsculas se convertían en una sola columna, y la lista `values` de una de ellas podía perderse. El editor sigue ignorando las mayúsculas al filtrar las sugerencias.
- **Una clave o columna puede tener como máximo 100 transformadores** (Python, JavaScript, Go). Más da el errno 81 en un filtro y el errno 22 en una lista de columnas. Un anfitrión puede cambiar el límite al crear el parser: la opción `max_transformers`, `maxTransformers`, `MaxTransformers`. Consulta [Límites del parser](/es/advanced/errors/#límites-del-parser).
- **Go: la ruta del módulo ahora es `github.com/iamtelescope/flyql/golang/v3`.** Go exige el sufijo `/v3` en la ruta de un módulo de versión 3. Ejecuta `go get github.com/iamtelescope/flyql/golang/v3` y añade `/v3` a cada importación, por ejemplo `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. Los nombres de los paquetes y la API no cambian.

## 2026.12.28
Versión: **2.3.0**

Conversiones de tipo para valores que son texto, un serializador de expresiones de columnas y más comprobaciones en el validador. Dos cambios pueden dar un diagnóstico nuevo para una consulta existente. Consulta los cambios de comportamiento más abajo.

Nuevas funcionalidades:

- **Conversiones de tipo `int` y `float`** (Python, JavaScript, Go), con los segundos nombres `toint` y `tofloat`. Una columna map como `Map(String, String)` contiene texto, así que `log_attributes.status >= 500` comparaba texto con un número. Ahora `log_attributes.status|int >= 500` compara números. Un valor que no es un número da null y no detiene la consulta. `int` no redondea: `500.5` da null. `nan` e `inf` dan null. Una comparación no encuentra null, tampoco con `!=` ni con `not in`, y `status|int = null` encuentra un valor que falta o que no es un número. Las reglas son las mismas en ClickHouse, PostgreSQL, StarRocks y el matcher en memoria. Consulta [Transformers](/es/syntax/transformers/#conversiones-de-tipo).
- **Tipo de valor de una columna map y el diagnóstico del validador `number_for_text_value`** (Python, JavaScript, Go), severidad `error`. El anfitrión puede definir el tipo de los valores de una columna `map`: `ValueType` en Go, `value_type` en Python, `valueType` en JavaScript. Cuando es `string`, `diagnose` da el diagnóstico para un número frente a un valor del map, y el mensaje nombra la conversión: `the values of 'attributes' are text; write attributes.status|int to compare as a number`. Cuando no está definido, nada cambia.
- **Diagnóstico del validador `invalid_regex`** (Python, JavaScript, Go), severidad `error`, para un patrón de `~` o `!~` que no compila como expresión regular RE2. Go hace la comprobación salvo que el anfitrión defina `SkipRegexCheck`. Python la hace cuando el extra `[re2]` está instalado, salvo que el anfitrión pase `check_regex=False`. JavaScript la hace cuando el anfitrión da una opción `regexEngine` a `diagnose`.
- **Una opción de `diagnose` que convierte `invalid_datetime_literal` en un error**: `StrictDatetimeLiterals` en Go, `strict_datetime_literals` en Python, `strictDatetimeLiterals` en JavaScript. El valor por defecto es una advertencia, como antes.
- **Serializador de columnas** (Python, JavaScript, Go): `serialize(columns)` en Python y JavaScript, `columns.Serialize(cols)` en Go. Es el inverso del parser de listas de columnas, para un programa que construye o cambia una expresión de columnas. Un segmento de nombre recibe comillas cuando las necesita, y un argumento de tipo string se pone entre comillas.
- **Referencia para agentes de IA**: los ejemplos siguen el registro de transformers del anfitrión, así que el texto no muestra un transformer que el anfitrión no tiene. El anfitrión puede dar un segundo registro para la sección de columnas.
- **Editor**: un transformer puede ser un segundo nombre de otro (`aliasOf` en JavaScript). El editor sugiere un segundo nombre solo cuando el texto escrito encaja únicamente con ese nombre.

Correcciones de errores:

- **Los generadores rechazaban una lista `in` en una clave con un transformer** (Python, JavaScript, Go) cuando el tipo de los valores no era el tipo de la columna: `message|len in [1, 2]` era un error. La lista se comprueba ahora contra la columna solo para una clave sin transformer.

Cambios de comportamiento:

- **`diagnose` comprueba ahora un literal de string contra el tipo de salida de una cadena de transformers.** `message|len = 'abc'` da `invalid_number_literal`; antes, una clave con un transformer no se comprobaba.
- **`diagnose` puede dar `invalid_regex` para una consulta que antes no daba ningún diagnóstico**, en Go por defecto y en Python cuando `re2` está instalado. Un anfitrión que se detiene ante un diagnóstico de severidad `error` detiene ahora una consulta así antes de que lo haga la base de datos.
- **El editor muestra `int` y `float` para cada clave**, porque aceptan una entrada de cualquier tipo.

## 2026.12.18
Versión: **2.2.0**

Una corrección para `ilike` en StarRocks, un único conjunto de reglas de `like` en los matchers en memoria y en los generadores SQL, un matcher de `LIKE` público en JavaScript y un nuevo diagnóstico del validador para un string que no es un número. Tres cambios pueden cambiar el resultado de una consulta existente o de `diagnose`. Consulta los cambios de comportamiento más abajo.

Nuevas funcionalidades:

- **Diagnóstico del validador `invalid_number_literal`** (Python, JavaScript, Go), severidad `error`. `diagnose` lo da para un literal de string que no es un número cuando el tipo de la columna es `int` o `float`: `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. Una base de datos no puede convertir un valor así al tipo de la columna, así que antes la consulta fallaba en la base de datos. Un string que es un número, como `'5'` o `'-1.5'`, es válido. Los operadores son `=`, `!=`, `>`, `>=`, `<`, `<=`, `in` y `not in`. Una clave con un transformer no se comprueba.
- **`compileLike(pattern, ignoreCase)` y `matchLike(compiled, value, maxSteps)`**, exportadas desde `flyql/matcher` (JavaScript). Un anfitrión puede comparar un patrón `LIKE` con un string sin una consulta parseada, con las mismas reglas y el mismo límite de trabajo que el matcher. Esto acepta también un patrón que un string de FlyQL no puede contener, como un patrón que termina con una barra invertida.
- **Referencia para agentes de IA: el error de parseo errno 2 de las listas de columnas** (`invalid character`, donde debe empezar un nombre de columna) está ahora en la lista de errores, con la indicación de que `*` no existe.

Correcciones de errores:

- **StarRocks: `ilike` daba SQL que StarRocks rechaza** (Python, JavaScript, Go). El generador escribía `ILIKE`, que StarRocks no tiene: `level ilike 'err%'` fallaba con un error de sintaxis. El generador escribe ahora `lower(level) LIKE lower('err%')`, la misma forma que ya tenía `not ilike`. Esto se aplica a una columna simple, una ruta JSON, una clave de map, un índice de array, un campo struct y una columna anidada.
- **Los matchers: `%` y `_` no coincidían con un salto de línea** (Python, JavaScript, Go). Para el valor `two\nlines`, `message like '%line%'` era falso en los matchers y verdadero en ClickHouse, PostgreSQL y StarRocks. Los comodines coinciden ahora con todos los caracteres, como en SQL. Un mensaje de log de más de una línea, como un stack trace, es el caso habitual.
- **Matchers de Python y JavaScript: una barra invertida antes de un carácter que no es `%` ni `_` se eliminaba del patrón.** `path like 'C:\dir%'` coincidía con `C:dir` y no coincidía con `C:\dir\file`. Una barra invertida así es ahora una barra invertida literal, como en el matcher de Go y en los generadores SQL. `\%` y `\_` son un `%` y un `_` literales, como antes.

Cambios de comportamiento:

- **`like`, `not like`, `ilike` y `not ilike` en los matchers pueden dar un resultado distinto para un valor con un salto de línea**, porque `%` y `_` ahora coinciden con él. El resultado es ahora el mismo que el del SQL generado.
- **En los matchers de Python y JavaScript, un patrón con una barra invertida antes de un carácter que no es `%` ni `_` necesita ahora esa barra invertida en el valor.**
- **`diagnose` puede dar un error para una consulta que antes no daba ningún diagnóstico**: una comparación de una columna `int` o `float` con un string que no es un número. Un anfitrión que se detiene ante un diagnóstico de severidad `error` detiene ahora una consulta así antes de que lo haga la base de datos.
- **El SQL de StarRocks para `ilike` tiene una forma distinta** (`lower(...) LIKE lower(...)`). Las filas que selecciona son las filas que `ILIKE` debía seleccionar.

## 2026.12.06
Versión: **2.1.0**

Una referencia para agentes de IA, un constructor de claves, nombres de columna entre comillas en una lista de columnas, rangos de error para el parser de listas de columnas y las correcciones de una auditoría de seguridad de las tres implementaciones. Dos correcciones añaden límites que pueden rechazar una consulta que antes se aceptaba: un máximo de 512 condiciones en una consulta y una duración máxima de 999,999,999 segundos. Consulta los cambios de comportamiento más abajo.

Correcciones de seguridad:

- **Go: una consulta que empieza por `|` detenía el proceso.** `Parse("|n")`, `|n=1` y `|n in [1]` provocaban un panic y no devolvían ningún error. Una clave sin nombre antes de un transformer da ahora el error de parseo `empty key` (errno 60) en los tres lenguajes, también en formas que Python y JavaScript aceptaban antes, como `|n in [1]`.
- **Inyección SQL a través de un objeto `Duration`** (Python, JavaScript). Un anfitrión que creaba un `Duration` a partir de datos externos, o que asociaba uno como parámetro, podía introducir texto en el intervalo SQL: el valor `0 SECOND) OR TRUE --` cambiaba el filtro en los tres dialectos. Un `Duration` acepta ahora solo un entero con una magnitud de 999,999,999 o menos y una de las unidades `s`, `m`, `h`, `d`, `w`. El constructor, la asociación de parámetros y los generadores hacen cada uno esta comprobación, así que un objeto modificado no puede llegar al SQL. Go tiene la misma comprobación (`ValidateDuration`).
- **Generadores de Python: el operador de un árbol modificado llegaba al SQL sin comprobación** (ClickHouse, StarRocks). En una comparación con `now()` o `ago()`, el texto del operador se escribía antes de validarlo, así que un árbol con el operador `IS NOT NULL OR TRUE --` daba `ts IS NOT NULL OR TRUE -- now()`. El parser no produce un árbol así; un anfitrión que construye o modifica un árbol a partir de datos externos sí podía. Los tres generadores de Python validan ahora el operador antes de todas las ramas, como ya hacían JavaScript y Go.
- **Una consulta plana y larga agotaba la pila.** `n=1 or n=1 or ...` no tiene paréntesis, así que el límite de profundidad no se aplicaba, pero su árbol tiene un nivel por cada condición. Con 1,000 condiciones, Python lanzaba `RecursionError` en la generación de SQL, en `diagnose`, en la asociación de parámetros y en la evaluación de coincidencias; JavaScript fallaba del mismo modo con más condiciones, y la generación de SQL de Go reservaba memoria en proporción al cuadrado del número de condiciones. El parser de consultas acepta ahora un máximo de 512 condiciones en una consulta (errno 79, `maximum number of conditions exceeded`). Consulta los cambios de comportamiento más abajo.
- **Editor de JavaScript: una sugerencia podía cambiar la consulta.** El editor insertaba en la consulta el nombre de una clave descubierta o de una columna tal como era. Un nombre procedente de los datos como `x="x" or active`, o `x, name as stolen` en el editor de columnas, se convertía en sintaxis de consulta cuando el usuario aceptaba la sugerencia. El editor pone ahora un nombre así entre comillas. La etiqueta que ve el usuario no cambia.
- **JavaScript: los nombres de `Object.prototype` superaban la comprobación del esquema y coincidían con los registros.** `diagnose` no daba ningún error `unknown column` para `constructor` ni para un nombre anidado como `data.constructor`, y `match('constructor', {})` y `match('data.constructor', {data: {}})` eran verdaderos. El esquema y el matcher leen ahora solo las propiedades propias. Un campo real con un nombre así funciona como antes.
- **Inyección en ClickHouse a través de un alias de `SELECT`** (Python, JavaScript, Go). El alias se ponía entre backticks y solo se duplicaba un backtick incluido en él. ClickHouse también interpreta un escape con barra invertida dentro de un identificador entre backticks, así que una barra invertida antes del backtick de cierre mantenía abierto el identificador y el texto que lo seguía se convertía en SQL: `` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` ejecutaba la subconsulta. Ahora se duplica la barra invertida, en un alias y en un nombre de columna que procede del anfitrión. Si usuarios no fiables pueden escribir la lista de columnas y generas SQL para ClickHouse, actualiza.

Nuevas funcionalidades:

- **Referencia para agentes de IA** (Python, JavaScript, Go). Un texto breve que describe la sintaxis de FlyQL y los códigos de error, generado a partir de las mismas fuentes que los parsers, para usarlo en un prompt. El sitio de documentación también lo sirve como `llms.txt` y `llms-full.txt`.
- **Constructor de claves: `format_key(segments)` y `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). Construyen el texto de una clave a partir de sus segmentos y añaden comillas y escapes solo donde el parser los necesita, así que `parse_key(format_key(segments))` da los mismos segmentos. Consulta [Construir una clave a partir de segmentos](/es/syntax/nested-keys/#construir-una-clave-a-partir-de-segmentos).
- **Segmentos entre comillas en una lista de columnas** (Python, JavaScript, Go). Un nombre de columna acepta las mismas comillas que una clave en un filtro: `labels."my key"`, `data.'a.b'.c as x`. Una comilla que no se cierra da el nuevo errno 19, `invalid column name`.
- **Rango en el `ParserError` de las listas de columnas** (`range` en Python y JavaScript, `Range` en Go). Da la posición del error en puntos de código, la misma unidad que el rango de un error de parseo de una consulta.
- **Rangos de segmentos en una columna parseada** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). Los validadores los usan, así que un diagnóstico sobre un segmento de un nombre de columna apunta a ese segmento también cuando el nombre tiene comillas o caracteres no ASCII.
- **Go: `transformers.NewRegistry()`** da un registro vacío, para un anfitrión que no permite ningún transformer o solo los suyos. Un `Registry` con valor cero es ahora seguro de usar. Consulta [Transformers personalizados](/es/advanced/custom-transformers/#registro-vacío).

Correcciones de errores:

- **Un `|` dentro de un segmento de clave entre comillas iniciaba un transformer.** `'a|b' = 1` y `parse_key("'a|b'")` fallaban. El `|` forma ahora parte del segmento.
- **Una comilla tras una barra invertida escapada no cerraba una clave entre comillas.** `'a\\' = 1` fallaba, porque el parser leía `\'` como una comilla escapada. El editor de JavaScript tenía el mismo fallo.
- **El alias por defecto de `SELECT` se cortaba en un `|` dentro de un segmento entre comillas** (ClickHouse, PostgreSQL, StarRocks), así que `m.'a|b'` y `m.'a|c'` recibían el mismo alias.
- **Los generadores SQL aceptaban como índice de array un texto que no es un número**, con resultados distintos en cada lenguaje. JavaScript leía `tags.'1; DROP'` y `tags.1e3` como el índice 1, y un número muy largo daba SQL no válido; Python aceptaba `1_0` y dígitos de otros sistemas de escritura; los tres leían `tags.-1` como un índice negativo. Un índice de array tiene ahora de 1 a 9 dígitos ASCII en los tres lenguajes, en `WHERE` y en `SELECT`. Cualquier otro texto es un error.
- **Los generadores de JavaScript leían `constructor`, `toString` y otros nombres de `Object.prototype` como columnas.** `SELECT` daba SQL como `Object`. Estos nombres dan ahora `unknown column`, en `SELECT` y en un filtro, como en Python y Go.
- **PostgreSQL y StarRocks: los caracteres BEL y VT cambiaban en un valor de tipo string.** Los generadores los escribían como `\a` y `\v`. PostgreSQL no tiene esos escapes y lee las letras `a` y `v`. Los caracteres pasan ahora al literal tal como son, también el salto de página en StarRocks. `sql_string_literal` tiene la misma corrección.
- **StarRocks: un `"` en un segmento entre comillas de una ruta de un string JSON cambiaba la ruta.** `js.'a"."b'` leía la clave `a` y después la clave `b`. Un segmento así es ahora un error, porque la forma entrecomillada de una ruta JSON de StarRocks no tiene escape para una comilla doble.
- **Python: una clave JSON con un salto de línea al final superaba la comprobación de claves** (ClickHouse, StarRocks). Ahora es un error, como en JavaScript y Go.
- **Go, PostgreSQL: `j.007` se leía como el índice JSON 7.** Ahora es un error, como en JavaScript y Python: un índice JSON no tiene ceros a la izquierda.
- **La comprobación truthy ignoraba el tipo que devuelve un transformer** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). `name|len` daba `length(name) != ''`, una comparación de un número con un string, y `message|split('.')` comparaba un array con `''`. La comprobación usa ahora el tipo de salida del último transformer: `!= 0` para un número, `IS NOT NULL` para un array. `not name|len` tiene la misma corrección.
- **PostgreSQL: una comparación de un valor JSON transformado usaba la guarda de tipo equivocada.** `data.x|len > 1` daba `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1`: la guarda procedía del número del lado derecho, así que la condición era falsa para cualquier string, y `not (data.x|len > 1)` era verdadera para todas las filas. La guarda procede ahora del tipo de entrada del primer transformer (`'string'` para `len`), y el valor transformado no lleva conversión de tipo.
- **Una comparación de un valor anidado con `null` daba `= NULL`** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks), que no es verdadero para ninguna fila. `data.x = null`, `tags.k != null` y lo mismo para un índice de array o un campo struct dan ahora una comprobación de null, por ejemplo `"data"->>'x' IS NULL` en PostgreSQL y `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` en ClickHouse. Como en los matchers, `= null` es verdadero para un valor null y para un valor ausente.
- **Los matchers convertían en texto un valor ausente antes de un transformer** (Python, JavaScript, Go). Para un registro sin `field`, `field|upper = 'NONE'` era verdadero en Python y `field|upper = 'NULL'` en JavaScript, y `field|len` era truthy. Un transformer de un valor null o ausente da ahora null, como en SQL: `field|len` es falso y `field|upper = null` es verdadero. Un transformer personalizado no recibe un valor null.
- **Matcher de Go: una ruta dentro de un array nativo se leía como un valor ausente.** Para el registro `{"arr": ["public", "secret"]}`, `arr.0="public"` era falso y `not (arr.0="public")` era verdadero. Python, JavaScript y SQL daban lo contrario. Un array procedente de un string JSON funcionaba; un `[]any` nativo ahora también funciona.
- **Los matchers aceptaban como índice de array un texto que no es un número.** JavaScript leía `arr.1junk` y `arr.1e0` como el índice 1; Python aceptaba un signo, espacios y `_`; Go aceptaba un signo. Los matchers usan ahora la regla de los generadores SQL: de 1 a 9 dígitos ASCII. Cualquier otro texto se lee como un valor ausente.
- **Una duración muy grande daba un intervalo incorrecto.** En Go, `ago(2635249153387078803w)` se desbordaba y daba un número distinto en la conversión a segundos. Python y JavaScript escribían el número en el SQL y la base de datos fallaba. Un número de duración superior a 999,999,999 es ahora el error de parseo `invalid duration value` (errno 73) en los tres lenguajes. Una duración de más de 999,999,999 segundos en total, como `ago(999999999w)`, es también un error de parseo (errno 73): PostgreSQL daba un error de rango para ella.
- **Editor de JavaScript: un fallo de la comprobación del esquema se mostraba como "sin problemas".** El editor capturaba la excepción y no mostraba ningún diagnóstico. Ahora muestra un diagnóstico de error con el código `invalid_ast`.

Cambios de comportamiento:

- **Una consulta puede tener un máximo de 512 condiciones.** Una consulta con más da el errno 79. Un anfitrión puede cambiar el límite en una instancia de `Parser` (`max_conditions`, `maxConditions`, `MaxConditions`); un valor de cero o menos lo elimina. Para muchos valores de una misma clave, usa una lista (`id in [1, 2, 3]`), que es una sola condición. Consulta [Límites del parser](/es/advanced/errors/#límites-del-parser).
- **Una duración puede ser como máximo de 999,999,999 segundos** (aproximadamente 31 años), en total para una llamada a `ago()`. El número de cada unidad también puede ser como máximo 999,999,999. `Duration` en Python y JavaScript lanza un error para un valor que no es un entero, para un valor mayor y para una unidad desconocida.
- **Una clave sin nombre es un error de parseo**: `|upper = 1`, `|n in [1]`.
- **Las posiciones del parser de listas de columnas de JavaScript** son ahora desplazamientos en puntos de código, la misma unidad que en Python y Go. Nada cambia para la entrada sin caracteres fuera del Plano Multilingüe Básico, como un emoji.
- **El `name` de una columna parseada es el texto de origen.** Para un nombre con comillas o escapes, los conserva (`labels."my key"`); los `segments` contienen los valores decodificados. Los nombres sin comillas no cambian.

## 2026.11.27
Versión: **2.0.0**

Seis correcciones de seguridad surgidas de una revisión de las tres implementaciones, columnas anidadas en los generadores SQL, nombres sin comillas con letras de cualquier sistema de escritura en todos los lenguajes y correcciones de Unicode en los parsers de Go. Es una versión mayor: dos cambios en el matcher de JavaScript pueden romper el código existente y el módulo de Go tiene una nueva ruta de importación. Consulta los cambios de comportamiento más abajo.

Correcciones de seguridad:

- **Inyección en PostgreSQL a través del delimitador de `split()`** (Python, JavaScript, Go). El delimitador se escapaba con `\'` dentro de un literal `'...'` normal. PostgreSQL solo interpreta un escape con barra invertida dentro de un literal `E'...'`, así que la comilla cerraba el string y el resto del delimitador se convertía en SQL: `message|split("'))) OR TRUE --") has "x"` eliminaba las condiciones que rodeaban al filtro. El delimitador pasa ahora por un único codificador adaptado al dialecto, que emite `E'...'` para PostgreSQL cuando el valor necesita un escape. Los paréntesis alrededor del fragmento generado no lo impedían.
- **Inyección en StarRocks a través de un segmento entrecomillado de una ruta struct** (Python, JavaScript, Go). Los campos de una ruta `STRUCT` se unían dentro de backticks sin escape alguno, así que un backtick en un segmento entrecomillado cerraba el identificador: `` profile."role` = 0) OR TRUE -- " = 0 ``. Ahora cada campo se entrecomilla por separado y cualquier backtick que contenga se duplica, en todos los operadores y en `SELECT`.
- **`LIKE` / `ILIKE` en JavaScript podían bloquear el bucle de eventos.** El matcher compilaba el patrón a un `RegExp`, y un patrón con muchos comodines `%` hacía backtracking sin límite sobre un valor de 41 caracteres. `LIKE` tiene ahora su propio matcher, sin backtracking. Divide el patrón en cada `%` y busca las partes de izquierda a derecha, así que el trabajo es lineal respecto a la longitud del valor más la longitud del patrón: un patrón de 100 KB sobre un valor de 100 KB tarda unos pocos milisegundos. Un tipo de patrón puede necesitar más trabajo, y un nuevo límite de trabajo lo detiene; consulta `maxLikeSteps` más abajo. Los resultados son los mismos que antes, incluidas las reglas de mayúsculas y minúsculas de `ILIKE`.
- **El parser de Go copiaba el token por cada carácter.** Un literal, una clave, un valor de lista, un nombre de parámetro o un argumento de transformer largos hacían que el parser reservara memoria en proporción al cuadrado de su longitud (874 MB para un literal de 40,000 bytes). El parser acumula ahora cada token en un búfer; el mismo literal reserva 12 MB. El parser de listas de columnas de Go tenía el mismo fallo con un nombre de columna, un alias, un nombre de transformer o de renderer y sus argumentos (822 MB para un alias de 40,000 bytes), y tiene la misma corrección.
- **Los parsers de Python hacían un trabajo cuadrático con un token largo.** El parser de consultas, el parser de claves y el parser de listas de columnas añadían cada carácter a un atributo de tipo string, y CPython copia el string completo cada vez. Un valor de 400,000 caracteres tardaba 4.4 segundos en analizarse, y un valor de 1.6 MB más de un minuto. Los parsers acumulan ahora cada token en una lista; el valor de 400,000 caracteres tarda 0.35 segundos.
- **Las regex de JavaScript (`~`, `!~`) podían bloquear el bucle de eventos.** El matcher usaba el `RegExp` integrado, que hace backtracking: un patrón como `(a+)+$` sobre un valor de 41 caracteres no terminaba. El matcher ya no tiene un motor de regex por defecto. El anfitrión selecciona uno con la nueva opción `regexEngine`, y no se recurre a `RegExp` de forma silenciosa. Consulta los cambios de comportamiento más abajo.

Si usuarios no fiables pueden escribir consultas, actualiza cuando generes SQL para PostgreSQL y el transformer `split` esté disponible, cuando generes SQL para StarRocks con un esquema que tenga columnas `STRUCT`, cuando uses el matcher de JavaScript, o cuando analices consultas o listas de columnas en Go o Python y no limites su longitud.

Nuevas funcionalidades:

- **Columnas anidadas en los generadores SQL** (Python, JavaScript, Go; ClickHouse, PostgreSQL, StarRocks). Una columna de un generador puede tener hijos, cada uno con su propio tipo, su expresión SQL y sus valores permitidos. Una clave como `subject.kind` se resuelve entonces como el hijo `kind` de la columna `subject`, en `WHERE`, en `SELECT` y en una referencia a columna en el lado del valor. Antes, un generador buscaba la columna solo por el primer segmento de clave y leía todos los demás segmentos como una ruta dentro de esa columna. El puente de esquema transporta los hijos al validador y al editor. Las columnas planas se comportan como antes. Consulta [Columnas anidadas](/es/sql/#columnas-anidadas).
- **`to_flyql_schema(columns)`** en los tres paquetes de dialecto de Python (`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`). La documentación nombraba esta función, pero Python no la tenía; Go y JavaScript sí.
- **Nombres sin comillas con letras y dígitos de cualquier sistema de escritura, en todos los lenguajes.** Python y Go ya aceptaban `имя = 'алиса'`; JavaScript solo aceptaba ASCII, así que el editor marcaba como error una consulta que el backend ejecutaba. El parser de consultas, el parser de listas de columnas, el validador y el editor de JavaScript usan ahora la misma regla: una letra o un dígito decimal de cualquier sistema de escritura, además de `_`, `-`, `:`, `/`, `@`. Los demás caracteres necesitan comillas, como antes. Consulta [Caracteres en los nombres de clave](/es/syntax/nested-keys/#caracteres-en-los-nombres-de-clave).
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go), exportadas desde el paquete de transformers. Un transformer personalizado debe usarla para cada argumento de tipo string que inserte en el SQL. Consulta [Transformers personalizados](/es/advanced/custom-transformers/#seguridad).
- **`quoteIdentifier(name)`** exportada desde `flyql/generators/starrocks` (JavaScript).
- **Opción `regexEngine` de `match()` y `Evaluator`** (JavaScript). Acepta una implementación de RE2 como `RE2JS` del paquete `re2js` (recomendada: tiempo lineal y el mismo dialecto de regex que los matchers de Python y Go), una función factoría o `'native'`. FlyQL no depende de ningún paquete RE2. Consulta [Motor de regex de JavaScript](/es/syntax/pattern-matching/#motor-de-regex-de-javascript).
- **Opción `maxLikeSteps` de `match()` y `Evaluator`** (JavaScript), y la constante exportada `DEFAULT_MAX_LIKE_STEPS` (10,000,000). Es el límite de trabajo para una comparación `like` / `ilike`. Un valor de cero o menos elimina el límite. Consulta [Límite de trabajo de LIKE en JavaScript](/es/syntax/pattern-matching/#límite-de-trabajo-de-like-en-javascript).

Correcciones de errores:

- **Go corrompía los caracteres no ASCII en las claves.** El parser de claves convertía cada byte de un carácter multibyte en un carácter propio, así que `msg."é"` daba el segmento `Ã©`. Afecta a los segmentos de clave, los caracteres escapados y los argumentos de transformers. El parser de listas de columnas de Go tenía el mismo fallo en los alias y en los argumentos de transformers (`message as имя` daba `ÐÐÑ`) y rechazaba algunos nombres de columna no ASCII.
- **Rangos dentro de una clave con caracteres no ASCII.** En Go, los rangos de los segmentos de clave y de los transformers situados tras un carácter no ASCII eran desplazamientos en bytes sumados a un desplazamiento en puntos de código, así que un diagnóstico apuntaba demasiado a la derecha. JavaScript tenía el mismo fallo con los caracteres fuera del Plano Multilingüe Básico, como un emoji. Todos los rangos son ahora desplazamientos en puntos de código.
- **El generador de ClickHouse en Python y Go dejaba sin comillas un nombre de columna no ASCII**, algo que ClickHouse rechaza. El nombre se pone ahora entre backticks, como ya hacía el generador de JavaScript.
- **Los validadores informaban `invalid_column_value` para una referencia a columna no ASCII** en el lado del valor, como `name = имя`. La comprobación acepta ahora las mismas letras que el parser.
- **Python lanzaba `ValueError` con un número muy largo.** Un parámetro posicional como `$1` o una duración como `ago(1h)` con más de 4,300 dígitos hacía que `parse()` lanzara el `ValueError` del límite de conversión de enteros de CPython, que no es un error de FlyQL. Un índice de parámetro largo se analiza ahora correctamente, y un número de duración largo da el error del parser `invalid duration value`.
- **Editor de JavaScript:** un hijo escrito a medias de una columna con nombre no ASCII (`данные.го`) ya no se marca como columna desconocida mientras el usuario escribe.

Cambios de comportamiento:

- **Go: la ruta del módulo ahora es `github.com/iamtelescope/flyql/golang/v2`.** Go exige el sufijo `/v2` en la ruta de un módulo de versión 2. Ejecuta `go get github.com/iamtelescope/flyql/golang/v2` y añade `/v2` a cada importación, por ejemplo `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. Los nombres de los paquetes y la API no cambian.
- **Matcher de JavaScript: `~` y `!~` necesitan `regexEngine`.** Sin esa opción lanzan un `FlyqlError` con el nuevo código `regex_engine_missing`. Para conservar el comportamiento anterior, pasa `{ regexEngine: 'native' }`. Para estar seguro con patrones de usuarios, pasa un motor RE2; RE2 rechaza un patrón con una retrorreferencia o un lookahead, igual que Python y Go. Los demás operadores, incluidos `like` e `ilike`, no se ven afectados.
- **Matcher de JavaScript: `like` e `ilike` tienen un límite de trabajo.** Una parte del patrón que mezcla texto literal y `_` entre dos `%`, como `%a_b%`, puede necesitar un trabajo más que lineal cuando su texto aparece muchas veces en el valor. Tras 10,000,000 comparaciones de caracteres en una de esas búsquedas, el matcher lanza un `FlyqlError` con el nuevo código `like_work_limit_exceeded`. Los patrones y valores habituales no se acercan al límite, y un patrón sin una parte así nunca se limita. Para eliminar el límite, pasa `{ maxLikeSteps: 0 }`.
- **Las posiciones del parser de listas de columnas de Go** son ahora desplazamientos en puntos de código, la misma unidad que usa el parser de consultas. Nada cambia para la entrada ASCII. Para la entrada no ASCII, las posiciones de error y los rangos dejan de ser desplazamientos en bytes.
- **Go y Python:** el parser conserva como máximo 64 caracteres de un operador clave-valor. Una secuencia más larga de caracteres de operador siempre fue un error; el mensaje `unknown operator` muestra ahora los primeros 64 caracteres.
- **El SQL generado para los casos corregidos** cambia: un delimitador de `split` con una comilla o una barra invertida en PostgreSQL, un nombre de campo struct con un backtick en StarRocks y un nombre de columna no ASCII en ClickHouse en Python y Go.

Documentación:

- [Transformers personalizados](/es/advanced/custom-transformers/#seguridad) decía que el método SQL de un transformer nunca recibe entrada de usuario. Era incorrecto: sus argumentos proceden del texto de la consulta. La sección describe ahora cómo codificarlos.
- Nuevas secciones: [Caracteres en los nombres de clave](/es/syntax/nested-keys/#caracteres-en-los-nombres-de-clave), columnas struct en [StarRocks](/es/sql/starrocks/#columnas-struct) y entrecomillado de identificadores en [ClickHouse](/es/sql/clickhouse/).
- [Coincidencia de patrones](/es/syntax/pattern-matching/) y la política de seguridad describen el matcher de `LIKE` de JavaScript, su límite de trabajo y la opción del motor de regex.
- Correcciones en los puntos donde la documentación no coincidía con el código. [Transformers personalizados](/es/advanced/custom-transformers/) usaba un `TransformerType` que no existe: el tipo es `Type`, un transformer tiene un miembro `description` y el ejemplo de Go ahora compila. [Tipos de columna](/es/advanced/column-types/) enumera 13 valores, con `DateTime`. El valor por defecto de `debounceMs` del editor es 150 ms. El ejemplo de lista de [AST](/es/advanced/ast/) muestra `valuesTypes`.

## 2026.08.25
Versión: **1.4.0**

Control sobre dónde acaba el panel de sugerencias en la página, para editores integrados dentro de una superposición del anfitrión.

Nuevas funcionalidades:

- **`--flyql-panel-z-index`** (por defecto `100`). La posición de apilamiento del panel era un literal, así que un anfitrión cuya superposición quedaba por encima solo podía resolver la colisión escribiendo una regla contra `.flyql-panel`. Los drawers y modales suelen situarse muy por encima de 100, lo que ocultaba el panel por completo mientras el editor seguía funcionando — la consulta se seguía parseando y las sugerencias se seguían calculando, pero no se veía nada.
- **Prop `panelContainer` en `FlyqlEditor` y `FlyqlColumns`** (por defecto `body`), en ambos paquetes. Acepta un selector o un elemento; el panel se monta allí mediante un portal en lugar de en `document.body` y hereda el contexto de apilamiento de ese elemento, así que no hacen falta cálculos de z-index. Si un destino no se puede resolver, se usa `body`, y el destino se vuelve a resolver cada vez que el panel se abre, de modo que también se detecta una superposición del anfitrión montada después del editor.
- **Atributo `data-flyql-panel`** en el nodo montado mediante el portal, para que los anfitriones que cierran una superposición con un `mousedown` fuera de ella puedan reconocer el panel sin depender de un nombre de clase interno. Con `panelContainer` definido, el panel es descendiente de la superposición y no necesita ninguna comprobación de este tipo.

Nada cambia para los usuarios actuales: el panel se sigue montando en `document.body` y se sigue apilando en 100.

## 2026.08.25
Versión: **1.3.0**

Puntos de enganche para integrar los editores en un sistema de diseño anfitrión: un modo de una sola línea, un botón de borrado y las medidas de caja que antes estaban fijadas en el código.

Nuevas funcionalidades:

- **Prop `multiline` en `FlyqlEditor` y `FlyqlColumns`** (por defecto `true`), en ambos paquetes. Con `false` el campo se mantiene en una línea: Shift+Enter ya no inserta un salto, los saltos que llegan por pegado, arrastre o IME se convierten en espacios, y las consultas largas se desplazan en horizontal en lugar de ajustarse.
- **Props `hasClear` y `clearButtonLabel`** (por defecto `false` y `'Clear'`). Un botón de borrado en el extremo final, que se renderiza solo cuando el campo tiene un valor. Al pulsarlo se vacía el campo por la vía normal de cambio de valor — el panel de sugerencias se cierra y los diagnósticos desaparecen igual que al borrar a mano — y el foco vuelve a la entrada.
- **Nuevas variables de tema** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight` y `--flyql-border-hover`, para el radio de las esquinas, el relleno vertical, el grosor de la etiqueta y el borde al pasar el cursor. Todas mantienen los valores actuales, así que nada cambia hasta que el anfitrión las defina. Consulta [Temas](/es/editor/theming/).

Correcciones de errores:

- **El espacio inicial ya no se desplaza fuera de vista.** Estaba en el `padding-inline-start` de la entrada, y el relleno de una caja con desplazamiento horizontal solo existe en la posición 0, por lo que una consulta desplazada quedaba bajo la etiqueta. Ambos espacios horizontales están ahora en `.flyql-<root>__container`, que no se desplaza.
- **La capa de resaltado ya no queda por detrás del cursor con el desplazamiento al máximo.** Un `width: 100%` en la capa anulaba su desplazamiento `right` — en una caja posicionada de forma absoluta, `width` gana a `right` — dejando las dos capas de texto con recorridos distintos.
- **`Home` y `End` mueven la vista, no solo el cursor.** Ambos fijan la selección tras `preventDefault()`, que suprime el desplazamiento automático del navegador; en una consulta desplazable el cursor quedaba fuera de pantalla y la pulsación parecía no hacer nada.

Documentación:

- El evento `submit` y la tabla de teclado indicaban Shift+Enter; los componentes siempre lo han emitido con Ctrl/Cmd+Enter. Corregido en los 11 idiomas, documentando además el comportamiento real de Shift+Enter.

Los anfitriones que sobrescriban directamente el relleno de `.flyql-<root>__input` deberían revisarlo: el resultado visual no cambia, pero el relleno horizontal está ahora en el contenedor.

## 2026.08.23
Versión: **1.2.0**

Los componentes del editor ahora admiten una etiqueta de texto junto al icono existente, en el espacio a la izquierda del campo. Consulta [Componente del editor](/es/editor/#etiqueta-e-icono).

Nuevas funcionalidades:

- **Prop `label` en `FlyqlEditor` y `FlyqlColumns`**, tanto en el paquete de Vue como en el de React. La etiqueta se renderiza dentro del campo, delante del texto de la consulta; una etiqueta demasiado larga se trunca con puntos suspensivos a la mitad del ancho del campo en lugar de comprimir la entrada. Al hacer clic en ella se enfoca la entrada, y una etiqueta de texto pasa a ser el nombre accesible de la entrada. Vue expone además un slot `label` para contenido más rico.
- **`icon` ahora es una prop en Vue**, donde antes solo existía como slot. Acepta un string (renderizado como texto), un componente o `false` para eliminar el icono integrado; el slot `icon` sigue teniendo prioridad sobre la prop. En React, la prop de render `icon` también acepta `false`.

Cambios de comportamiento:

- **El icono y la etiqueta comparten un nuevo elemento flex de prefijo.** `.flyql-<root>__icon` ya no está posicionado de forma absoluta — está dentro de `.flyql-<root>__prefix`, y el relleno izquierdo de la entrada ya no reserva espacio para él. Las hojas de estilo que posicionaban el icono por su cuenta deben actualizarse; las que solo redefinen variables `--flyql-*` no se ven afectadas.
- **`--flyql-code-font-family` ahora usa una pila de fuentes real** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — en lugar de `monospace` a secas, que se resolvía a una fuente distinta en cada navegador (Menlo en Chrome en macOS, Courier en Safari) y cambiaba las métricas con las que se alinean el icono y la etiqueta. Define la variable explícitamente para conservar el comportamiento anterior.
- **El icono integrado de lupa se desplazó una unidad del viewBox hacia abajo** para que su aro, y no el aro más el mango, quede centrado sobre el texto.

Nuevas variables de tema — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset` y `--flyql-label-offset` — controlan el color de la etiqueta, la caja de línea de la entrada, el espacio entre icono, etiqueta y texto, y los dos ajustes ópticos. Consulta [Temas](/es/editor/theming/).

## 2026.08.14
Versión: **1.1.1**

Correcciones de errores:

- **Comparaciones booleanas sobre rutas JSON en el generador de PostgreSQL.** Un literal booleano sin comillas sobre una ruta JSON (`jsonb_column.enabled = true`) caía en la comparación de texto por defecto, generando SQL inválido (`text = boolean`), mientras que un booleano entre comillas (`= 'true'`) quedaba protegido por `jsonb_typeof = 'string'` y silenciosamente no coincidía con ningún booleano JSON. Los booleanos sin comillas ahora generan una condición de protección `jsonb_typeof(...) = 'boolean'` con un cast `::boolean`, reflejando el manejo de números, en Go, Python y JavaScript.

## 2026.08.12
Versión: **1.1.0**

La lista de valores permitidos `values` de las columnas ahora se aplica de forma consistente — y solo donde tiene sentido — en los generadores SQL, el matcher en memoria y el validador. Consulta [Lista de valores permitidos](/es/syntax/values/#lista-de-valores-permitidos) para ver la semántica completa.

Cambios de comportamiento:

- **Las listas `in` / `not in` se validan contra la lista de valores permitidos.** Cada elemento de la lista en una columna con lista de valores permitidos se comprueba durante la generación de SQL; un elemento fuera de la lista ahora falla con `unknown value` en lugar de coincidir silenciosamente con cero filas. Los elementos null y las referencias a columna están exentos. Las consultas que antes generaban SQL con elementos de lista con erratas ahora serán rechazadas.
- **El matcher en memoria aplica la lista de valores permitidos.** Al evaluar con un esquema cuyas columnas declaran `values`, un valor `=` / `!=` o un elemento de lista `in` fuera de la lista permitida lanza `unknown value` (antes se evaluaba silenciosamente, rompiendo la paridad con los generadores). La evaluación sin esquema no cambia.
- **Nuevo diagnóstico del validador `value_not_allowed`.** `diagnose()` ahora emite un error con posición cuando un valor de igualdad o un elemento de una lista `in` queda fuera de la lista de valores permitidos de la columna. Los puentes de esquema de dialecto a núcleo (`ToFlyQLSchema` / `toFlyQLSchema`) ahora transportan `values`, por lo que los esquemas convertidos con ellos participan en el diagnóstico.

Para desactivar la comprobación en una columna, elimina su lista `values` del esquema.

Correcciones de errores:

- **`= null` funciona en columnas con lista de valores permitidos.** Null es un predicado de presencia, no un valor de dominio: `col = null` / `col != null` en una columna con lista de valores permitidos `values` ahora generan `IS NULL` / `IS NOT NULL` en lugar de fallar con `unknown value`.
- **Los patrones ya no se comprueban contra la lista de valores permitidos.** Los patrones `like` / `ilike` / `~` / `!~` en columnas con lista de valores permitidos se generan con normalidad; antes, cualquier patrón que no estuviera literalmente presente en la lista era rechazado, lo que hacía imposible la coincidencia de patrones en esas columnas.
- **El generador de PostgreSQL en Go resuelve las referencias a columna del lado derecho antes de la comprobación de la lista de valores permitidos.** `col = other_column` en una columna con lista de valores permitidos ahora genera una comparación de columna con columna en todos los generadores; antes, el generador de PostgreSQL en Go lo rechazaba con `unknown value` mientras que ClickHouse y StarRocks lo aceptaban.

Documentación:

- Nueva sección [Lista de valores permitidos](/es/syntax/values/#lista-de-valores-permitidos) y una nota [NOT IN y NULL de SQL](/es/syntax/lists/#not-in-y-null-de-sql) sobre la lógica de tres valores, en los 11 idiomas.

## 2026.07.21
Versión: **1.0.2**

Correcciones de errores:

- **Desplazamientos de carácter consistentes para la entrada no ASCII.** El parser ahora recorre la entrada por punto de código Unicode en los tres lenguajes (Go la recorre como `[]rune`, JavaScript como `Array.from(text)`), por lo que los desplazamientos de `Range` avanzan un paso por carácter, sea cual sea su ancho en bytes o en UTF-16. Antes, el cirílico y otros caracteres multibyte/astrales desincronizaban los desplazamientos entre las implementaciones de Go, JavaScript y Python.
- **Desplazamientos de tokens en puntos de código en `tokenize()`.** `tokenize()` ahora informa `start`/`end` como desplazamientos en puntos de código Unicode en todos los lenguajes, idénticos entre Python, Go y JavaScript para cualquier entrada. Antes, Go emitía tramos de tokens medidos en bytes y JavaScript emitía tramos en unidades de código UTF-16 para los caracteres no ASCII (y astrales), lo que rompía la invariante de desplazamientos sin huecos.
- **Escapado de strings válido para PostgreSQL.** El generador de PostgreSQL ahora emite literales de string con escape (`E'...'`) para los valores que contienen secuencias de escape con barra invertida, como comillas o saltos de línea. Un literal simple `'...'` trata las barras invertidas literalmente bajo `standard_conforming_strings` (el valor por defecto), lo que podía producir SQL inválido; los valores que no necesitan escapado se siguen renderizando como `'...'` simples.

## 2026.05.08
Versión: **1.0.0**

Lanzamiento público inicial.
