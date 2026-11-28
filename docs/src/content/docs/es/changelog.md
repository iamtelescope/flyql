---
title: Registro de cambios
---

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
