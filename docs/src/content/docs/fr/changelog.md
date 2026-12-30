---
title: Journal des modifications
---

## 2026.12.30
Version : **3.0.0**

Des paramètres pour les tableaux de bord : listes entières, noms entre accolades, modèles dans les chaînes entre guillemets, colonnes comme valeurs, une valeur pour « aucun filtre », et paramètres dans les listes de colonnes. L'éditeur complète et vérifie les noms. Certaines requêtes acceptées auparavant sont désormais des erreurs ; le cas le plus important est un mot sans guillemets qui n'est pas une colonne. Voir les changements de comportement ci-dessous.

Nouvelles fonctionnalités :

- **Littéraux de date sans guillemets** (Python, JavaScript, Go) : `day > 2026-01-31`, `ts >= 2026-01-31T10:20:30Z`. Le type de littéral est `date`, et le résultat est le même qu'avec le texte entre guillemets. Auparavant, une telle valeur était une référence de colonne, et le validateur donnait une erreur. L'éditeur et `highlight()` affichent une date avec la classe `flyql-date`, et sa couleur est `--flyql-date-color`. Voir [Dates](/fr/syntax/dates/).
- **Un paramètre comme liste entière** (Python, JavaScript, Go) : `status in $codes` et `status not in $codes`. La valeur est une liste, et le résultat est le même que pour une liste littérale. Voir [Paramètres](/fr/syntax/parameters/#listes-entières).
- **Accolades : `${name}`** est identique à `$name`. Une accolade qui n'est pas fermée donne le nouvel errno 80, `unclosed parameter brace`.
- **Lister les paramètres d'une requête** : `parameters(node)` en Python et en JavaScript, `Parameters(node)` en Go. Le résultat contient le nom, l'emplacement et la plage de chaque utilisation, par exemple pour afficher un champ de saisie pour chaque paramètre.
- **Une option qui accepte des valeurs que la requête n'utilise pas** : `allow_unused` en Python, `allowUnused` en JavaScript, `AllowUnused` en Go. La valeur par défaut est une erreur, comme auparavant. En Go, les options se trouvent dans la nouvelle fonction `BindParamsWithOptions`.
- **Modèles dans les chaînes entre guillemets** avec l'option `interpolate` : `host like '${env}-%'`. La valeur est échappée pour l'opérateur, de sorte qu'elle est toujours du texte dans une expression régulière et dans un motif `like`. Un modificateur écrit la valeur à sa manière, par exemple `${hosts:csv}` une fois que l'hôte a enregistré un modificateur nommé `csv` ; `raw` est le seul modificateur intégré. Par défaut, une chaîne entre guillemets reste du texte. Voir [Modèles de chaîne](/fr/syntax/parameters/#modèles-de-chaîne).
- **`ColumnRef`** : une valeur de paramètre qui est le nom d'une colonne. `price > $limit` avec `ColumnRef("min_price")` compare deux colonnes. Une valeur de type chaîne est toujours une chaîne.
- **`Unset`** : une valeur de paramètre qui signifie « aucun filtre ». La condition est supprimée, comme si la requête ne la contenait pas, y compris avec `!=`, `not in` et `not`. Voir [Unset](/fr/syntax/parameters/#unset).
- **Paramètres dans les listes de colonnes** : `tags|split($sep)`, `host as h|href($base)`. Le paquet columns a ses propres fonctions `parameters` et `bindParams` (`bind_params`, `BindParams`), avec les mêmes options. Les nouveaux errnos sont 20 et 21.
- **Diagnostic du validateur `unknown_parameter`** (Python, JavaScript, Go), de sévérité `warning`, pour un paramètre que l'hôte ne définit pas. La vérification ne s'exécute que lorsque l'hôte donne la liste des noms à `diagnose` : `parameters` en Python et en JavaScript, `Parameters` en Go.
- **Éditeur** : autocomplétion des noms de paramètres après `$` et `${`, y compris dans les listes et dans les arguments des fonctions, des transformateurs et des renderers. La nouvelle option `interpolate` ajoute l'autocomplétion, la coloration et les diagnostics de `${name}` dans les chaînes entre guillemets, et `modifiers` donne les noms après `${name:`. Les composants Vue et React ont les props `parameters`, `interpolate` et `modifiers`. `highlight()` et `tokenize()` acceptent aussi `interpolate`.

Corrections de bugs :

- **`not (not a = 1)` était lu comme `not a = 1`** (Python, JavaScript, Go), et le filtre trouvait les lignes contraires. C'est maintenant équivalent à `a = 1`.
- **ClickHouse : une date-heure avec `Z` ou un décalage donnait une erreur de la base de données** sur une colonne `DateTime` ou `DateTime64`, y compris entre guillemets. Les générateurs écrivent maintenant `parseDateTime64BestEffort('2026-01-31T10:20:30Z', 0)`.
- **Un paramètre dans l'argument d'un transformateur n'était pas lié** (Python, JavaScript, Go). `tags|split($sep)` découpait selon le texte `$sep`, et `bindParams` donnait l'erreur `unused parameter: sep`.
- **`diagnose` donnait `value_not_allowed` pour un paramètre** sur une colonne avec une liste de valeurs autorisées `values`.
- **Les générateurs refusaient une liste contenant uniquement des références de colonne** sur une colonne qui n'est pas du texte : `count in [status]` donnait une incompatibilité de types.
- **Go et JavaScript : la plage d'un élément de liste entre guillemets ne comprenait pas ses guillemets.** Elle les comprend désormais, comme en Python.
- **Go acceptait `$00` comme paramètre positionnel.** C'est désormais une erreur, comme en Python et en JavaScript.
- **Une erreur dans une clé était perdue avant `)`** (Python, JavaScript, Go) : `(a||upper = 1)` était lu comme une condition avec une clé vide. C'est maintenant une erreur.
- **Le matcher et `diagnose` ne vérifiaient pas la liste `values` d'une colonne imbriquée** (Python, JavaScript, Go). `user.role = 'bad'` est maintenant une erreur, comme dans les générateurs SQL.
- **Le matcher donnait un résultat faux pour une colonne de date et une liste contenant une colonne** (Python, JavaScript, Go) : `day in [other_day]` ne trouvait pas les dates égales, et `not in` les trouvait.
- **Go acceptait un paramètre positionnel avec un très grand numéro**, et Python donnait une `ValueError` pour des milliers de chiffres. Les deux donnent maintenant `unbound parameter: $1`, comme JavaScript.
- **Un chemin de milliers de segments prenait un temps quadratique** dans les générateurs SQL et, dans le matcher, du côté droit d'une comparaison (Python, JavaScript, Go). Le temps est maintenant linéaire.
- **Une chaîne de conversions produisait un SQL très volumineux** (Python, JavaScript, Go). `a|float|float|float|float|float|float = 0` donnait 353 Ko de SQL pour PostgreSQL. Une chaîne dont le SQL contient la colonne plus de `100` fois est maintenant une erreur, tout comme des transformateurs qui produisent plus de `1000000` caractères de SQL dans une instruction.
- **Go : une valeur `*big.Int` donnait une erreur dans les générateurs SQL**, et un null dans une liste `[]*big.Int` arrêtait le programme. Les deux fonctionnent maintenant.
- **Go : la mémoire des générateurs SQL augmentait avec le carré de la longueur du filtre.** L'augmentation est maintenant linéaire.
- **Un schéma sérialisé perdait la casse des noms de colonnes imbriquées** (Python, JavaScript, Go) : `Name` devenait `name`.
- **Éditeur : l'autocomplétion après `a = $` n'affichait pas les paramètres, et `getQueryStatus()` indiquait que `a = $x` n'était pas complète.**

Changements de comportement :

- **Une valeur sans guillemets qui n'est pas une colonne du schéma donne désormais l'erreur `unknown column`** dans les générateurs SQL et dans le matcher avec un schéma (Python, JavaScript, Go). Auparavant, elle devenait une chaîne sans avertissement : `level = error` était identique à `level = 'error'`. Il en va de même pour un motif sans guillemets : `host like web%`. Mettez une telle valeur entre guillemets. Un matcher sans schéma ne change pas.
- **Dans un matcher avec un schéma, une colonne du côté droit que l'enregistrement n'a pas est null**, et une comparaison avec elle ne donne aucune correspondance, comme en SQL. Auparavant, le nom de la colonne était utilisé comme une chaîne. Un `not` devant une telle comparaison la rend vraie.
- **Un `$` sans guillemets dans l'argument d'un transformateur ou d'un renderer commence un paramètre.** `split($)` est désormais une erreur, et `split($x)` a besoin d'une valeur. Mettez le texte entre guillemets : `split('$')`.
- **Composants Vue et React : la valeur par défaut de `parameters` est `null`, et non un tableau vide.** Un tableau vide signifie désormais qu'aucun nom n'est connu, de sorte que chaque paramètre reçoit un avertissement.
- **Le type de valeur d'une date sans guillemets dans l'AST est désormais `date`, et non `column`.** Un programme qui lit l'AST doit connaître ce nouveau type.
- **Le nom d'un paramètre ne contient que des lettres ASCII, des chiffres ASCII et `_`**, désormais aussi en Python et en Go. Auparavant, ces deux langages acceptaient les lettres de toute écriture, comme `$имя`. Un tel nom donne maintenant l'erreur `invalid character in parameter name`, errno 5, comme en JavaScript.
- **Un bind a des limites** (Python, JavaScript, Go) : `100000` éléments dans les paramètres de liste et `10000000` caractères dans les chaînes des valeurs. Une valeur compte à chaque utilisation dans la requête.
- **Les noms de colonnes du schéma sont maintenant sensibles à la casse** (Python, JavaScript, Go), comme ils l'ont toujours été dans les générateurs SQL. `Host` et `host` sont des colonnes différentes, y compris pour les colonnes imbriquées. Si le schéma n'a que `host`, `Host = 'x'` donne maintenant `unknown column` dans `diagnose` et dans l'éditeur. Avant, deux noms qui ne diffèrent que par la casse devenaient une seule colonne, et la liste `values` de l'une d'elles pouvait être perdue. L'éditeur ignore toujours la casse quand il filtre les suggestions.
- **Une clé ou une colonne peut avoir au plus 100 transformateurs** (Python, JavaScript, Go). Au-delà, c'est l'errno 81 dans un filtre et l'errno 22 dans une liste de colonnes. Un hôte peut modifier la limite à la création du parseur : l'option `max_transformers`, `maxTransformers`, `MaxTransformers`. Voir [Limites du parseur](/fr/advanced/errors/#limites-du-parseur).
- **Go : le chemin du module est désormais `github.com/iamtelescope/flyql/golang/v3`.** Go exige le suffixe `/v3` dans le chemin d'un module en version 3. Exécutez `go get github.com/iamtelescope/flyql/golang/v3` et ajoutez `/v3` à chaque import, par exemple `github.com/iamtelescope/flyql/golang/v3/generators/postgresql`. Les noms des paquets et l'API ne changent pas.

## 2026.12.28
Version : **2.3.0**

Des conversions de type pour les valeurs qui sont du texte, un sérialiseur pour les expressions de colonnes, et davantage de vérifications dans le validateur. Deux changements peuvent donner un nouveau diagnostic pour une requête existante. Voir les changements de comportement ci-dessous.

Nouvelles fonctionnalités :

- **Conversions de type `int` et `float`** (Python, JavaScript, Go), avec les seconds noms `toint` et `tofloat`. Une colonne map telle que `Map(String, String)` contient du texte, de sorte que `log_attributes.status >= 500` comparait du texte à un nombre. Désormais, `log_attributes.status|int >= 500` compare des nombres. Une valeur qui n'est pas un nombre donne null et n'arrête pas la requête. `int` n'arrondit pas : `500.5` donne null. `nan` et `inf` donnent null. Une comparaison ne trouve pas null, y compris pour `!=` et `not in`, et `status|int = null` trouve une valeur qui est absente ou qui n'est pas un nombre. Les règles sont les mêmes dans ClickHouse, PostgreSQL, StarRocks et le matcher en mémoire. Voir [Transformateurs](/fr/syntax/transformers/#conversions-de-type).
- **Type de valeur d'une colonne map et diagnostic du validateur `number_for_text_value`** (Python, JavaScript, Go), de sévérité `error`. L'hôte peut définir le type des valeurs d'une colonne `map` : `ValueType` en Go, `value_type` en Python, `valueType` en JavaScript. Lorsqu'il vaut `string`, `diagnose` donne le diagnostic pour un nombre comparé à une valeur de la map, et le message nomme la conversion : `the values of 'attributes' are text; write attributes.status|int to compare as a number`. Lorsqu'il n'est pas défini, rien ne change.
- **Diagnostic du validateur `invalid_regex`** (Python, JavaScript, Go), de sévérité `error`, pour un motif de `~` ou de `!~` qui ne se compile pas comme une expression régulière RE2. Go effectue la vérification, sauf si l'hôte définit `SkipRegexCheck`. Python l'effectue lorsque l'extra `[re2]` est installé, sauf si l'hôte passe `check_regex=False`. JavaScript l'effectue lorsque l'hôte donne une option `regexEngine` à `diagnose`.
- **Une option de `diagnose` qui fait de `invalid_datetime_literal` une erreur** : `StrictDatetimeLiterals` en Go, `strict_datetime_literals` en Python, `strictDatetimeLiterals` en JavaScript. La valeur par défaut est un avertissement, comme auparavant.
- **Sérialiseur de colonnes** (Python, JavaScript, Go) : `serialize(columns)` en Python et en JavaScript, `columns.Serialize(cols)` en Go. C'est l'inverse du parseur de liste de colonnes, pour un programme qui construit ou modifie une expression de colonnes. Un segment de nom reçoit des guillemets lorsqu'il en a besoin, et un argument de type chaîne est mis entre guillemets.
- **Référence pour les agents IA** : les exemples suivent le registre de transformateurs de l'hôte, de sorte que le texte ne montre pas un transformateur que l'hôte n'a pas. L'hôte peut donner un second registre pour la section sur les colonnes.
- **Éditeur** : un transformateur peut être un second nom pour un autre (`aliasOf` en JavaScript). L'éditeur ne suggère un second nom que lorsque le texte saisi ne correspond qu'à ce nom.

Corrections de bugs :

- **Les générateurs refusaient une liste `in` sur une clé avec un transformateur** (Python, JavaScript, Go) lorsque le type des valeurs n'était pas le type de la colonne : `message|len in [1, 2]` était une erreur. La liste n'est désormais vérifiée par rapport à la colonne que pour une clé sans transformateur.

Changements de comportement :

- **`diagnose` vérifie désormais un littéral de chaîne par rapport au type de sortie d'une chaîne de transformateurs.** `message|len = 'abc'` donne `invalid_number_literal` ; auparavant, une clé avec un transformateur n'était pas vérifiée.
- **`diagnose` peut donner `invalid_regex` pour une requête qui ne donnait aucun diagnostic auparavant**, par défaut en Go, et en Python lorsque `re2` est installé. Un hôte qui s'arrête sur un diagnostic de sévérité `error` arrête désormais une telle requête avant la base de données.
- **L'éditeur affiche `int` et `float` pour chaque clé**, car ils acceptent une entrée de n'importe quel type.

## 2026.12.18
Version : **2.2.0**

Un correctif pour `ilike` sur StarRocks, un seul ensemble de règles `like` dans les matchers en mémoire et les générateurs SQL, un matcher `LIKE` public en JavaScript, et un nouveau diagnostic du validateur pour une chaîne qui n'est pas un nombre. Trois changements peuvent modifier le résultat d'une requête existante ou de `diagnose`. Voir les changements de comportement ci-dessous.

Nouvelles fonctionnalités :

- **Diagnostic du validateur `invalid_number_literal`** (Python, JavaScript, Go), de sévérité `error`. `diagnose` le donne pour un littéral de chaîne qui n'est pas un nombre lorsque le type de la colonne est `int` ou `float` : `status = 'abc'`, `ratio >= 'high'`, `status in [1, 'two']`. Une base de données ne peut pas convertir une telle valeur vers le type de la colonne, de sorte que la requête échouait auparavant dans la base de données. Une chaîne qui est un nombre, comme `'5'` ou `'-1.5'`, est valide. Les opérateurs sont `=`, `!=`, `>`, `>=`, `<`, `<=`, `in` et `not in`. Une clé avec un transformateur n'est pas vérifiée.
- **`compileLike(pattern, ignoreCase)` et `matchLike(compiled, value, maxSteps)`** exportés depuis `flyql/matcher` (JavaScript). Un hôte peut faire correspondre un motif `LIKE` à une chaîne sans requête analysée, avec les mêmes règles et la même limite de travail que le matcher. Cela accepte aussi un motif qu'une chaîne FlyQL ne peut pas contenir, comme un motif qui se termine par une barre oblique inverse.
- **Référence pour les agents IA : l'erreur d'analyse de colonnes errno 2** (`invalid character`, là où un nom de colonne doit commencer) figure désormais dans la liste des erreurs, avec l'indication que `*` n'existe pas.

Corrections de bugs :

- **StarRocks : `ilike` donnait du SQL que StarRocks refuse** (Python, JavaScript, Go). Le générateur écrivait `ILIKE`, que StarRocks n'a pas : `level ilike 'err%'` échouait avec une erreur de syntaxe. Le générateur écrit désormais `lower(level) LIKE lower('err%')`, la même forme que celle qu'avait déjà `not ilike`. Cela s'applique à une colonne simple, à un chemin JSON, à une clé de map, à un index de tableau, à un champ de struct et à une colonne imbriquée.
- **Les matchers : `%` et `_` ne correspondaient pas à un saut de ligne** (Python, JavaScript, Go). Pour la valeur `two\nlines`, `message like '%line%'` était faux dans les matchers et vrai dans ClickHouse, PostgreSQL et StarRocks. Les jokers correspondent désormais à tous les caractères, comme en SQL. Un message de journal de plus d'une ligne, comme une trace de pile, est le cas habituel.
- **Matchers Python et JavaScript : une barre oblique inverse placée avant un caractère qui n'est ni `%` ni `_` était retirée du motif.** `path like 'C:\dir%'` correspondait à `C:dir` et ne correspondait pas à `C:\dir\file`. Une telle barre oblique inverse est désormais une barre oblique inverse littérale, comme dans le matcher Go et dans les générateurs SQL. `\%` et `\_` sont un `%` et un `_` littéraux, comme auparavant.

Changements de comportement :

- **`like`, `not like`, `ilike` et `not ilike` dans les matchers peuvent donner un résultat différent pour une valeur avec un saut de ligne**, car `%` et `_` y correspondent désormais. Le résultat est désormais le même que celui du SQL généré.
- **Dans les matchers Python et JavaScript, un motif avec une barre oblique inverse placée avant un caractère qui n'est ni `%` ni `_` exige désormais cette barre oblique inverse dans la valeur.**
- **`diagnose` peut donner une erreur pour une requête qui ne donnait aucun diagnostic auparavant** : une comparaison d'une colonne `int` ou `float` avec une chaîne qui n'est pas un nombre. Un hôte qui s'arrête sur un diagnostic de sévérité `error` arrête désormais une telle requête avant la base de données.
- **Le SQL de `ilike` pour StarRocks a une forme différente** (`lower(...) LIKE lower(...)`). Les lignes qu'il sélectionne sont celles que `ILIKE` devait sélectionner.

## 2026.12.06
Version : **2.1.0**

Une référence pour les agents IA, un constructeur de clés, des noms de colonnes entre guillemets dans une liste de colonnes, des plages d'erreur pour le parseur de liste de colonnes, et les correctifs issus d'un audit de sécurité des trois implémentations. Deux correctifs ajoutent des limites qui peuvent rejeter une requête acceptée auparavant : un maximum de 512 conditions dans une requête, et une durée maximale de 999,999,999 secondes. Voir les changements de comportement ci-dessous.

Correctifs de sécurité :

- **Go : une requête commençant par `|` arrêtait le processus.** `Parse("|n")`, `|n=1` et `|n in [1]` provoquaient un panic au lieu d'une erreur. Une clé sans nom avant un transformateur donne désormais l'erreur d'analyse `empty key` (errno 60) dans les trois langages, y compris pour des formes que Python et JavaScript acceptaient auparavant, comme `|n in [1]`.
- **Injection SQL par un objet `Duration`** (Python, JavaScript). Un hôte qui créait une `Duration` à partir de données externes, ou qui en liait une comme paramètre, pouvait insérer du texte dans l'intervalle SQL : la valeur `0 SECOND) OR TRUE --` modifiait le filtre dans les trois dialectes. Une `Duration` n'accepte désormais qu'un entier dont la valeur absolue est inférieure ou égale à 999,999,999 et l'une des unités `s`, `m`, `h`, `d`, `w`. Le constructeur, la liaison des paramètres et les générateurs effectuent chacun cette vérification, de sorte qu'un objet modifié ne peut pas passer dans le SQL. Go a la même vérification (`ValidateDuration`).
- **Générateurs Python : l'opérateur d'un arbre modifié passait dans le SQL sans vérification** (ClickHouse, StarRocks). Pour une comparaison avec `now()` ou `ago()`, le texte de l'opérateur était écrit avant sa validation, de sorte qu'un arbre avec l'opérateur `IS NOT NULL OR TRUE --` donnait `ts IS NOT NULL OR TRUE -- now()`. Le parseur ne produit pas un tel arbre ; un hôte qui construit ou modifie un arbre à partir de données externes le pouvait. Les trois générateurs Python valident désormais l'opérateur avant toutes les branches, comme le faisaient JavaScript et Go.
- **Une longue requête plate épuisait la pile.** `n=1 or n=1 or ...` n'a pas de parenthèses, donc la limite de profondeur ne s'appliquait pas, mais son arbre a un niveau par condition. Avec 1,000 conditions, Python levait `RecursionError` dans la génération SQL, `diagnose`, la liaison des paramètres et le matching ; JavaScript échouait de la même manière avec davantage de conditions, et la génération SQL en Go allouait de la mémoire en proportion du carré de leur nombre. Le parseur de requêtes accepte désormais un maximum de 512 conditions dans une requête (errno 79, `maximum number of conditions exceeded`). Voir les changements de comportement ci-dessous.
- **Éditeur JavaScript : une suggestion pouvait modifier la requête.** L'éditeur insérait tel quel dans la requête le nom d'une clé découverte ou d'une colonne. Un nom provenant des données, comme `x="x" or active`, ou `x, name as stolen` dans l'éditeur de colonnes, devenait de la syntaxe de requête lorsque l'utilisateur acceptait la suggestion. L'éditeur met désormais un tel nom entre guillemets. Le libellé que voit l'utilisateur ne change pas.
- **JavaScript : les noms de `Object.prototype` passaient la vérification du schéma et correspondaient à des enregistrements.** `diagnose` ne donnait aucune erreur `unknown column` pour `constructor` ni pour un nom imbriqué tel que `data.constructor`, et `match('constructor', {})` et `match('data.constructor', {data: {}})` étaient vrais. Le schéma et le matcher ne lisent désormais que les propriétés propres. Un champ réel portant un tel nom fonctionne comme auparavant.
- **Injection ClickHouse par un alias de `SELECT`** (Python, JavaScript, Go). L'alias était mis entre backticks et seul un backtick qu'il contenait était doublé. ClickHouse interprète aussi un échappement par barre oblique inverse à l'intérieur d'un identifiant entre backticks : une barre oblique inverse placée avant le backtick fermant gardait donc l'identifiant ouvert et le texte qui suivait devenait du SQL : `` m.k as x\, m.'`, (SELECT 1) AS z -- ' `` exécutait la sous-requête. Une barre oblique inverse est désormais doublée, dans un alias et dans un nom de colonne fourni par l'hôte. Si des utilisateurs non fiables peuvent écrire la liste de colonnes et que vous générez du SQL ClickHouse, mettez à niveau.

Nouvelles fonctionnalités :

- **Référence pour les agents IA** (Python, JavaScript, Go). Un texte court qui décrit la syntaxe FlyQL et les codes d'erreur, produit à partir des mêmes sources que les parseurs, à utiliser dans un prompt. Le site de documentation le sert aussi sous les noms `llms.txt` et `llms-full.txt`.
- **Constructeur de clés : `format_key(segments)` et `format_key_segment(segment)`** (Python), **`formatKey` / `formatKeySegment`** (JavaScript), **`FormatKey` / `FormatKeySegment`** (Go). Ils construisent le texte d'une clé à partir de ses segments et n'ajoutent des guillemets et des échappements que là où le parseur en a besoin, de sorte que `parse_key(format_key(segments))` donne les mêmes segments. Voir [Construire une clé à partir de segments](/fr/syntax/nested-keys/#construire-une-clé-à-partir-de-segments).
- **Segments entre guillemets dans une liste de colonnes** (Python, JavaScript, Go). Un nom de colonne accepte les mêmes guillemets qu'une clé dans un filtre : `labels."my key"`, `data.'a.b'.c as x`. Un guillemet non fermé donne le nouvel errno 19, `invalid column name`.
- **Plage sur la `ParserError` de la liste de colonnes** (`range` en Python et en JavaScript, `Range` en Go). Elle donne la position de l'erreur en points de code, la même unité que celle de la plage d'une erreur d'analyse de requête.
- **Plages de segments sur une colonne analysée** (`segment_ranges`, `segmentRanges`, `SegmentRanges`). Les validateurs les utilisent, de sorte qu'un diagnostic portant sur un segment d'un nom de colonne pointe vers ce segment, y compris lorsque le nom contient des guillemets ou des caractères non ASCII.
- **Go : `transformers.NewRegistry()`** donne un registre vide, pour un hôte qui n'autorise aucun transformateur ou seulement les siens. Un `Registry` à la valeur zéro peut désormais être utilisé sans risque. Voir [Transformateurs personnalisés](/fr/advanced/custom-transformers/#registre-vide).

Corrections de bugs :

- **Un `|` à l'intérieur d'un segment de clé entre guillemets démarrait un transformateur.** `'a|b' = 1` et `parse_key("'a|b'")` échouaient. Le `|` fait désormais partie du segment.
- **Un guillemet après une barre oblique inverse échappée ne fermait pas une clé entre guillemets.** `'a\\' = 1` échouait, car le parseur lisait `\'` comme un guillemet échappé. L'éditeur JavaScript avait le même défaut.
- **L'alias `SELECT` par défaut était coupé à un `|` situé dans un segment entre guillemets** (ClickHouse, PostgreSQL, StarRocks), de sorte que `m.'a|b'` et `m.'a|c'` recevaient le même alias.
- **Les générateurs SQL acceptaient comme index de tableau un texte qui n'est pas un nombre**, avec des résultats différents dans chaque langage. JavaScript lisait `tags.'1; DROP'` et `tags.1e3` comme l'index 1, et un nombre très long donnait du SQL invalide ; Python acceptait `1_0` et des chiffres d'autres écritures ; les trois lisaient `tags.-1` comme un index négatif. Un index de tableau est désormais composé de 1 à 9 chiffres ASCII dans les trois langages, dans `WHERE` et dans `SELECT`. Tout autre texte est une erreur.
- **Les générateurs JavaScript lisaient `constructor`, `toString` et d'autres noms de `Object.prototype` comme des colonnes.** `SELECT` donnait du SQL tel que `Object`. Ces noms donnent désormais `unknown column`, dans `SELECT` et dans un filtre, comme en Python et en Go.
- **PostgreSQL et StarRocks : les caractères BEL et VT étaient modifiés dans une valeur de type chaîne.** Les générateurs les écrivaient sous la forme `\a` et `\v`. PostgreSQL n'a pas ces échappements et lit les lettres `a` et `v`. Les caractères passent désormais tels quels dans le littéral, de même que le saut de page pour StarRocks. `sql_string_literal` reçoit le même correctif.
- **StarRocks : un `"` dans un segment entre guillemets d'un chemin de chaîne JSON modifiait le chemin.** `js.'a"."b'` lisait la clé `a`, puis la clé `b`. Un tel segment est désormais une erreur, car la forme entre guillemets d'un chemin JSON StarRocks n'a pas d'échappement pour un guillemet double.
- **Python : une clé JSON terminée par un saut de ligne passait la vérification de clé** (ClickHouse, StarRocks). C'est désormais une erreur, comme en JavaScript et en Go.
- **Go, PostgreSQL : `j.007` était lu comme l'index JSON 7.** C'est désormais une erreur, comme en JavaScript et en Python : un index JSON n'a pas de zéros en tête.
- **Le test truthy ignorait le type que renvoie un transformateur** (Python, JavaScript, Go ; ClickHouse, PostgreSQL, StarRocks). `name|len` donnait `length(name) != ''`, une comparaison d'un nombre avec une chaîne, et `message|split('.')` comparait un tableau avec `''`. Le test utilise désormais le type de sortie du dernier transformateur : `!= 0` pour un nombre, `IS NOT NULL` pour un tableau. `not name|len` reçoit le même correctif.
- **PostgreSQL : une comparaison d'une valeur JSON transformée utilisait la mauvaise garde de type.** `data.x|len > 1` donnait `jsonb_typeof("data"->'x') = 'number' AND (LENGTH(...))::numeric > 1` : la garde provenait du nombre du côté droit, de sorte que la condition était fausse pour chaque chaîne, et `not (data.x|len > 1)` était vrai pour chaque ligne. La garde provient désormais du type d'entrée du premier transformateur (`'string'` pour `len`), et la valeur transformée n'a pas de cast.
- **Une comparaison d'une valeur imbriquée avec `null` donnait `= NULL`** (Python, JavaScript, Go ; ClickHouse, PostgreSQL, StarRocks), ce qui n'est vrai pour aucune ligne. `data.x = null`, `tags.k != null` et les mêmes formes pour un index de tableau ou un champ de struct donnent désormais un test de null, par exemple `"data"->>'x' IS NULL` dans PostgreSQL et `(NOT mapContains(tags, 'k') OR tags['k'] IS NULL)` dans ClickHouse. Comme dans les matchers, `= null` est vrai pour une valeur null et pour une valeur absente.
- **Les matchers produisaient du texte à partir d'une valeur absente avant un transformateur** (Python, JavaScript, Go). Pour un enregistrement sans `field`, `field|upper = 'NONE'` était vrai en Python et `field|upper = 'NULL'` en JavaScript, et `field|len` était truthy. Un transformateur appliqué à une valeur null ou absente donne désormais null, comme en SQL : `field|len` est faux, et `field|upper = null` est vrai. Un transformateur personnalisé ne reçoit pas de valeur null.
- **Matcher Go : un chemin dans un tableau natif était lu comme une valeur absente.** Pour l'enregistrement `{"arr": ["public", "secret"]}`, `arr.0="public"` était faux et `not (arr.0="public")` était vrai. Python, JavaScript et SQL donnaient l'inverse. Un tableau issu d'une chaîne JSON fonctionnait ; un `[]any` natif fonctionne désormais aussi.
- **Les matchers acceptaient comme index de tableau un texte qui n'est pas un nombre.** JavaScript lisait `arr.1junk` et `arr.1e0` comme l'index 1 ; Python acceptait un signe, des espaces et `_` ; Go acceptait un signe. Les matchers appliquent désormais la règle des générateurs SQL : 1 à 9 chiffres ASCII. Tout autre texte est lu comme une valeur absente.
- **Une durée très grande donnait un intervalle erroné.** En Go, `ago(2635249153387078803w)` débordait vers un autre nombre lors de la conversion en secondes. Python et JavaScript écrivaient le nombre dans le SQL et la base de données échouait. Un nombre de durée supérieur à 999,999,999 donne désormais l'erreur d'analyse `invalid duration value` (errno 73) dans les trois langages. Une durée de plus de 999,999,999 secondes au total, telle que `ago(999999999w)`, est aussi une erreur d'analyse (errno 73) : PostgreSQL donnait une erreur de plage pour celle-ci.
- **Éditeur JavaScript : un échec de la vérification du schéma s'affichait comme « aucun problème ».** L'éditeur interceptait l'exception et n'affichait aucun diagnostic. Il affiche désormais un diagnostic d'erreur avec le code `invalid_ast`.

Changements de comportement :

- **Une requête peut avoir au maximum 512 conditions.** Une requête qui en a davantage donne l'errno 79. Un hôte peut modifier la limite sur une instance de `Parser` (`max_conditions`, `maxConditions`, `MaxConditions`) ; une valeur nulle ou négative la supprime. Pour de nombreuses valeurs d'une même clé, utilisez une liste (`id in [1, 2, 3]`), qui compte pour une seule condition. Voir [Limites du parseur](/fr/advanced/errors/#limites-du-parseur).
- **Une durée peut valoir au plus 999,999,999 secondes** (environ 31 ans), au total pour un appel à `ago()`. Le nombre de chaque unité peut aussi valoir au plus 999,999,999. `Duration` en Python et en JavaScript lève une erreur pour une valeur qui n'est pas un entier, pour une valeur plus grande et pour une unité inconnue.
- **Une clé sans nom est une erreur d'analyse** : `|upper = 1`, `|n in [1]`.
- **Les positions du parseur de liste de colonnes JavaScript** sont désormais des offsets en points de code, la même unité qu'en Python et en Go. Rien ne change pour une entrée sans caractères hors du plan multilingue de base, comme un emoji.
- **Le `name` d'une colonne analysée est le texte source.** Pour un nom avec des guillemets ou des échappements, il les conserve (`labels."my key"`) ; les `segments` contiennent les valeurs décodées. Les noms sans guillemets ne changent pas.

## 2026.11.27
Version : **2.0.0**

Six correctifs de sécurité issus d'une revue des trois implémentations, des colonnes imbriquées dans les générateurs SQL, des noms sans guillemets avec des lettres de n'importe quelle écriture dans tous les langages, et des corrections Unicode dans les parseurs Go. Il s'agit d'une version majeure : deux changements dans le matcher JavaScript peuvent casser du code existant, et le module Go a un nouveau chemin d'import. Voir les changements de comportement ci-dessous.

Correctifs de sécurité :

- **Injection PostgreSQL par le séparateur de `split()`** (Python, JavaScript, Go). Le séparateur était échappé avec `\'` à l'intérieur d'un littéral `'...'` ordinaire. PostgreSQL n'interprète un échappement par barre oblique inverse que dans un littéral `E'...'` : le guillemet fermait donc la chaîne et le reste du séparateur devenait du SQL : `message|split("'))) OR TRUE --") has "x"` supprimait les conditions autour du filtre. Le séparateur passe désormais par un encodeur unique adapté au dialecte, qui émet `E'...'` pour PostgreSQL lorsque la valeur nécessite un échappement. Les parenthèses autour du fragment généré n'empêchaient pas cette injection.
- **Injection StarRocks par un segment de chemin de struct entre guillemets** (Python, JavaScript, Go). Les champs d'un chemin `STRUCT` étaient assemblés entre backticks sans échappement, de sorte qu'un backtick dans un segment entre guillemets fermait l'identifiant : `` profile."role` = 0) OR TRUE -- " = 0 ``. Chaque champ est désormais mis entre backticks séparément et un backtick présent dans le nom est doublé, dans tous les opérateurs et dans `SELECT`.
- **`LIKE` / `ILIKE` en JavaScript pouvait bloquer la boucle d'événements.** Le matcher compilait le motif en `RegExp`, et un motif avec de nombreux jokers `%` provoquait un retour sur trace sans limite sur une valeur de 41 caractères. `LIKE` dispose désormais de son propre algorithme de correspondance, sans retour sur trace. Il découpe le motif à chaque `%` et recherche les parties de gauche à droite, de sorte que le travail est linéaire par rapport à la longueur de la valeur plus la longueur du motif : un motif de 100 KB appliqué à une valeur de 100 KB prend quelques millisecondes. Un type de motif peut nécessiter plus de travail, et une nouvelle limite de travail l'arrête, voir `maxLikeSteps` ci-dessous. Les résultats sont les mêmes qu'auparavant, y compris les règles de casse de `ILIKE`.
- **Le parseur Go copiait le token à chaque caractère.** Un littéral, une clé, une valeur de liste, un nom de paramètre ou un argument de transformateur de grande longueur amenait le parseur à allouer de la mémoire en proportion du carré de cette longueur (874 MB pour un littéral de 40,000 octets). Le parseur accumule désormais chaque token dans un tampon ; le même littéral alloue 12 MB. Le parseur de liste de colonnes Go avait le même défaut pour un nom de colonne, un alias, un nom de transformateur ou de renderer, et leurs arguments (822 MB pour un alias de 40,000 octets), et reçoit le même correctif.
- **Les parseurs Python effectuaient un travail quadratique sur un long token.** Le parseur de requêtes, le parseur de clés et le parseur de liste de colonnes ajoutaient chaque caractère à un attribut de type chaîne, et CPython copie la chaîne entière à chaque fois. L'analyse d'une valeur de 400,000 caractères prenait 4.4 secondes, et celle d'une valeur de 1.6 MB plus d'une minute. Les parseurs accumulent désormais chaque token dans une liste ; la valeur de 400,000 caractères prend 0.35 seconde.
- **Les regex (`~`, `!~`) en JavaScript pouvaient bloquer la boucle d'événements.** Le matcher utilisait le `RegExp` intégré, qui procède par retour sur trace : un motif comme `(a+)+$` sur une valeur de 41 caractères ne se terminait pas. Le matcher n'a désormais plus de moteur regex par défaut. L'hôte en sélectionne un avec la nouvelle option `regexEngine`, et il n'y a pas de repli silencieux vers `RegExp`. Voir les changements de comportement ci-dessous.

Si des utilisateurs non fiables peuvent écrire des requêtes, mettez à niveau lorsque vous générez du SQL PostgreSQL et que le transformateur `split` est disponible, lorsque vous générez du SQL StarRocks pour un schéma comportant des colonnes `STRUCT`, lorsque vous utilisez le matcher JavaScript, ou lorsque vous analysez des requêtes ou des listes de colonnes en Go ou en Python sans limiter leur longueur.

Nouvelles fonctionnalités :

- **Colonnes imbriquées dans les générateurs SQL** (Python, JavaScript, Go ; ClickHouse, PostgreSQL, StarRocks). Une colonne de générateur peut avoir des enfants, chacun avec son propre type, sa propre expression SQL et ses propres valeurs autorisées. Une clé comme `subject.kind` est alors résolue vers l'enfant `kind` de la colonne `subject`, dans `WHERE`, dans `SELECT` et dans une référence de colonne du côté de la valeur. Auparavant, un générateur trouvait une colonne à partir du seul premier segment de clé et lisait tous les autres segments comme un chemin à l'intérieur de cette colonne. La passerelle de schéma transmet les enfants au validateur et à l'éditeur. Les colonnes plates se comportent comme auparavant. Voir [Colonnes imbriquées](/fr/sql/#colonnes-imbriquées).
- **`to_flyql_schema(columns)`** dans les trois paquets de dialecte Python (`flyql.generators.clickhouse`, `.postgresql`, `.starrocks`). La documentation nommait cette fonction, mais Python ne l'avait pas ; Go et JavaScript l'avaient.
- **Noms sans guillemets avec des lettres et des chiffres de n'importe quelle écriture, dans tous les langages.** Python et Go acceptaient déjà `имя = 'алиса'` ; JavaScript n'acceptait que l'ASCII, si bien que l'éditeur signalait comme erreur une requête que le backend exécutait. Le parseur de requêtes, le parseur de liste de colonnes, le validateur et l'éditeur JavaScript appliquent désormais la même règle : une lettre ou un chiffre décimal de n'importe quelle écriture, ainsi que `_`, `-`, `:`, `/`, `@`. Les autres caractères exigent des guillemets, comme auparavant. Voir [Caractères dans les noms de clés](/fr/syntax/nested-keys/#caractères-dans-les-noms-de-clés).
- **`sql_string_literal(dialect, value)`** (Python), **`sqlStringLiteral`** (JavaScript), **`SQLStringLiteral`** (Go), exportées depuis le paquet des transformateurs. Un transformateur personnalisé doit l'utiliser pour chaque argument de type chaîne qu'il insère dans le SQL. Voir [Transformateurs personnalisés](/fr/advanced/custom-transformers/#sécurité).
- **`quoteIdentifier(name)`** exportée depuis `flyql/generators/starrocks` (JavaScript).
- **Option `regexEngine` de `match()` et de `Evaluator`** (JavaScript). Elle accepte une implémentation RE2 comme `RE2JS` du paquet `re2js` (recommandé : temps linéaire, et le même dialecte regex que les matchers Python et Go), une fonction fabrique ou `'native'`. FlyQL ne dépend d'aucun paquet RE2. Voir [Moteur regex JavaScript](/fr/syntax/pattern-matching/#moteur-regex-javascript).
- **Option `maxLikeSteps` de `match()` et de `Evaluator`** (JavaScript), et la constante exportée `DEFAULT_MAX_LIKE_STEPS` (10,000,000). C'est la limite de travail pour une comparaison `like` / `ilike`. Une valeur nulle ou négative supprime la limite. Voir [Limite de travail de LIKE en JavaScript](/fr/syntax/pattern-matching/#limite-de-travail-de-like-en-javascript).

Corrections de bugs :

- **Go altérait les caractères non ASCII dans les clés.** Le parseur de clés transformait chaque octet d'un caractère multi-octets en un caractère distinct, de sorte que `msg."é"` donnait le segment `Ã©`. Les segments de clé, les caractères échappés et les arguments de transformateur sont concernés. Le parseur de liste de colonnes Go avait le même défaut pour les alias et les arguments de transformateur (`message as имя` donnait `ÐÐÑ`) et rejetait certains noms de colonnes non ASCII.
- **Plages à l'intérieur d'une clé contenant des caractères non ASCII.** En Go, les plages des segments de clé et des transformateurs situés après un caractère non ASCII étaient des offsets en octets ajoutés à un offset en points de code, de sorte qu'un diagnostic pointait trop à droite. JavaScript avait le même défaut pour les caractères hors du plan multilingue de base, comme un emoji. Toutes les plages sont désormais des offsets en points de code.
- **Le générateur ClickHouse en Python et en Go laissait sans guillemets un nom de colonne non ASCII**, ce que ClickHouse rejette. Le nom est désormais placé entre backticks, comme le faisait déjà le générateur JavaScript.
- **Les validateurs signalaient `invalid_column_value` pour une référence de colonne non ASCII** du côté de la valeur, comme `name = имя`. La vérification accepte désormais les mêmes lettres que le parseur.
- **Python levait `ValueError` pour un nombre très long.** Un paramètre positionnel comme `$1` ou une durée comme `ago(1h)` de plus de 4,300 chiffres amenait `parse()` à lever la `ValueError` de la limite de conversion des entiers de CPython, qui n'est pas une erreur FlyQL. Un long indice de paramètre est désormais analysé, et un long nombre de durée donne l'erreur de parseur `invalid duration value`.
- **Éditeur JavaScript :** un enfant partiellement saisi d'une colonne au nom non ASCII (`данные.го`) n'est plus signalé comme colonne inconnue pendant la saisie.

Changements de comportement :

- **Go : le chemin du module est désormais `github.com/iamtelescope/flyql/golang/v2`.** Go exige le suffixe `/v2` dans le chemin d'un module en version 2. Exécutez `go get github.com/iamtelescope/flyql/golang/v2` et ajoutez `/v2` à chaque import, par exemple `github.com/iamtelescope/flyql/golang/v2/generators/postgresql`. Les noms des paquets et l'API ne changent pas.
- **Matcher JavaScript : `~` et `!~` nécessitent `regexEngine`.** Sans cette option, ils lèvent une `FlyqlError` avec le nouveau code `regex_engine_missing`. Pour conserver l'ancien comportement, passez `{ regexEngine: 'native' }`. Pour être en sécurité avec des motifs provenant d'utilisateurs, passez un moteur RE2 ; RE2 rejette un motif contenant une référence arrière ou une assertion avant (lookahead), comme le font Python et Go. Tous les autres opérateurs, y compris `like` et `ilike`, ne sont pas concernés.
- **Matcher JavaScript : `like` et `ilike` ont une limite de travail.** Une partie de motif qui mélange du texte littéral et `_` entre deux `%`, comme `%a_b%`, peut nécessiter un travail plus que linéaire lorsque son texte apparaît de nombreuses fois dans la valeur. Après 10,000,000 comparaisons de caractères dans une telle recherche, le matcher lève une `FlyqlError` avec le nouveau code `like_work_limit_exceeded`. Les motifs et les valeurs usuels ne s'approchent pas de la limite, et un motif sans une telle partie n'est jamais limité. Pour supprimer la limite, passez `{ maxLikeSteps: 0 }`.
- **Les positions du parseur de liste de colonnes Go** sont désormais des offsets en points de code, la même unité que celle du parseur de requêtes. Rien ne change pour une entrée ASCII. Pour une entrée non ASCII, les positions d'erreur et les plages, jusqu'ici des offsets en octets, changent.
- **Go et Python :** le parseur conserve au plus 64 caractères d'un opérateur clé-valeur. Une suite plus longue de caractères d'opérateur a toujours été une erreur ; le message `unknown operator` affiche désormais les 64 premiers caractères.
- **Le SQL généré pour les cas corrigés** change : un séparateur de `split` contenant un guillemet ou une barre oblique inverse sur PostgreSQL, un nom de champ de struct contenant un backtick sur StarRocks, et un nom de colonne non ASCII sur ClickHouse en Python et en Go.

Documentation :

- [Transformateurs personnalisés](/fr/advanced/custom-transformers/#sécurité) affirmait que la méthode SQL d'un transformateur ne reçoit jamais d'entrée utilisateur. C'était faux : ses arguments proviennent du texte de la requête. La section décrit désormais comment les encoder.
- Nouvelles sections : [Caractères dans les noms de clés](/fr/syntax/nested-keys/#caractères-dans-les-noms-de-clés), les colonnes struct dans [StarRocks](/fr/sql/starrocks/#colonnes-struct) et la mise entre guillemets des identifiants dans [ClickHouse](/fr/sql/clickhouse/).
- [Correspondance de motifs](/fr/syntax/pattern-matching/) et la politique de sécurité décrivent l'algorithme `LIKE` de JavaScript, sa limite de travail et l'option du moteur regex.
- Corrections aux endroits où la documentation ne concordait pas avec le code. [Transformateurs personnalisés](/fr/advanced/custom-transformers/) utilisait un `TransformerType` qui n'existe pas : le type est `Type`, un transformateur possède un membre `description`, et l'exemple Go compile désormais. [Types de colonnes](/fr/advanced/column-types/) liste 13 valeurs, dont `DateTime`. La valeur par défaut de `debounceMs` dans l'éditeur est de 150 ms. L'exemple de liste dans [AST](/fr/advanced/ast/) montre `valuesTypes`.

## 2026.08.25
Version : **1.4.0**

La maîtrise de l'endroit où le panneau de suggestions atterrit dans la page, pour les éditeurs placés dans un calque de l'hôte.

Nouvelles fonctionnalités :

- **`--flyql-panel-z-index`** (`100` par défaut). La position d'empilement du panneau était une valeur en dur : un hôte dont le calque passait au-dessus ne pouvait corriger la collision qu'en écrivant une règle sur `.flyql-panel`. Les drawers et modales se placent couramment bien au-delà de 100, ce qui masquait entièrement le panneau alors que l'éditeur continuait de fonctionner — la requête était toujours analysée, les suggestions étaient toujours calculées, mais rien n'était visible.
- **Prop `panelContainer` sur `FlyqlEditor` et `FlyqlColumns`** (`body` par défaut), dans les deux paquets. Accepte un sélecteur ou un élément ; le panneau y est porté plutôt que dans `document.body` et hérite du contexte d'empilement de cet élément, sans aucun calcul de z-index. Une cible impossible à résoudre retombe sur `body`, et la cible est résolue de nouveau à chaque ouverture du panneau : un calque de l'hôte monté après l'éditeur est donc pris en compte.
- **Attribut `data-flyql-panel`** sur le nœud porté, pour que les hôtes qui ferment un calque sur un `mousedown` extérieur reconnaissent le panneau sans dépendre d'un nom de classe interne. Avec `panelContainer`, le panneau est un descendant du calque et cette vérification devient inutile.

Rien ne change pour les utilisateurs actuels : le panneau est toujours porté dans `document.body` et s'empile toujours à 100.

## 2026.08.25
Version : **1.3.0**

Des points d'ancrage pour intégrer les éditeurs dans un système de design hôte : un mode une ligne, un bouton d'effacement et les mesures de boîte jusque-là figées dans le code.

Nouvelles fonctionnalités :

- **Prop `multiline` sur `FlyqlEditor` et `FlyqlColumns`** (`true` par défaut), dans les deux paquets. Avec `false`, le champ reste sur une ligne : Shift+Entrée n'insère plus de saut, les sauts de ligne arrivant par collage, glisser-déposer ou IME deviennent des espaces, et les requêtes longues défilent horizontalement au lieu de se replier.
- **Props `hasClear` et `clearButtonLabel`** (`false` et `'Clear'` par défaut). Un bouton d'effacement au bord de fin, affiché seulement si le champ a une valeur. Un clic vide le champ par le chemin de valeur habituel — le panneau de suggestions se ferme et les diagnostics disparaissent exactement comme lors d'une suppression manuelle — et rend le focus à la saisie.
- **Nouvelles variables de thème** `--flyql-border-radius`, `--flyql-padding-block`, `--flyql-label-font-weight` et `--flyql-border-hover`, pour le rayon des coins, le padding vertical, la graisse du libellé et la bordure au survol. Toutes reprennent par défaut les valeurs actuelles : rien ne change tant qu'un hôte ne les définit pas. Voir [Thèmes](/fr/editor/theming/).

Corrections de bugs :

- **L'espace de début ne disparaît plus au défilement.** Il vivait dans le `padding-inline-start` de la saisie, et le padding d'une boîte à défilement horizontal n'existe qu'à la position de défilement 0 : une requête défilée passait sous le libellé. Les deux espaces horizontaux sont désormais portés par `.flyql-<root>__container`, qui ne défile pas.
- **La couche de coloration ne reste plus en retrait du curseur en fin de défilement.** Un `width: 100%` sur la couche écrasait son décalage `right` — sur une boîte en position absolue, `width` l'emporte sur `right` — laissant aux deux couches de texte des amplitudes de défilement différentes.
- **`Home` et `End` déplacent la vue, pas seulement le curseur.** Tous deux fixent la sélection après `preventDefault()`, ce qui supprime le défilement automatique du navigateur ; sur une requête défilante, le curseur sortait de l'écran et la touche semblait sans effet.

Documentation :

- L'événement `submit` et le tableau des raccourcis clavier indiquaient Shift+Entrée ; les composants l'émettent depuis toujours sur Ctrl/Cmd+Entrée. Corrigé dans les 11 locales, avec le comportement réel de Shift+Entrée documenté à côté.

Les hôtes qui surchargent directement le padding de `.flyql-<root>__input` devraient le revérifier : le rendu est inchangé, mais le padding horizontal est maintenant porté par le conteneur.

## 2026.08.23
Version : **1.2.0**

Les composants d'édition acceptent désormais un libellé textuel à côté de l'icône existante, dans l'emplacement à gauche du champ. Voir [Composant éditeur](/fr/editor/#libellé-et-icône).

Nouvelles fonctionnalités :

- **Prop `label` sur `FlyqlEditor` et `FlyqlColumns`**, dans les paquets Vue et React. Le libellé est rendu dans le champ, avant le texte de la requête ; un libellé trop long est tronqué par des points de suspension à la moitié de la largeur du champ plutôt que de comprimer la saisie. Un clic dessus donne le focus à la saisie, et un libellé textuel devient le nom accessible du champ. Vue expose en plus un slot `label` pour du contenu plus riche.
- **`icon` est maintenant une prop en Vue**, alors qu'elle n'existait que comme slot. Elle accepte une chaîne (rendue comme texte), un composant, ou `false` pour supprimer l'icône intégrée ; le slot `icon` reste prioritaire sur la prop. En React, la prop de rendu `icon` accepte également `false`.

Changements de comportement :

- **L'icône et le libellé partagent un nouvel élément flex de préfixe.** `.flyql-<root>__icon` n'est plus positionné en absolu : il se trouve dans `.flyql-<root>__prefix`, et le padding gauche de la saisie ne lui réserve plus de place. Les feuilles de style qui positionnaient l'icône elles-mêmes doivent être mises à jour ; celles qui se contentent de redéfinir des variables `--flyql-*` ne sont pas concernées.
- **`--flyql-code-font-family` utilise désormais une vraie pile de polices** — `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — au lieu du simple `monospace`, qui se résolvait en une police différente dans chaque navigateur (Menlo dans Chrome sur macOS, Courier dans Safari) et modifiait les métriques sur lesquelles s'alignent l'icône et le libellé. Définissez la variable explicitement pour conserver l'ancien comportement.
- **La loupe intégrée a été décalée d'une unité de viewBox vers le bas** afin que son anneau, et non l'anneau plus le manche, soit centré sur le texte.

Nouvelles variables de thème — `--flyql-label-color`, `--flyql-line-height`, `--flyql-prefix-gap`, `--flyql-icon-offset` et `--flyql-label-offset` — pilotent la couleur du libellé, la boîte de ligne de la saisie, l'espace entre icône, libellé et texte, et les deux corrections optiques. Voir [Thèmes](/fr/editor/theming/).

## 2026.08.14
Version : **1.1.1**

Corrections de bugs :

- **Comparaisons booléennes sur les chemins JSON dans le générateur PostgreSQL.** Un littéral booléen nu sur un chemin JSON (`jsonb_column.enabled = true`) retombait sur la comparaison texte par défaut, générant du SQL invalide (`text = boolean`), tandis qu'un booléen entre guillemets (`= 'true'`) était protégé par une garde `jsonb_typeof = 'string'` et ne correspondait silencieusement à rien face aux booléens JSON. Les booléens nus génèrent désormais une garde `jsonb_typeof(...) = 'boolean'` avec un cast `::boolean`, à l'image du traitement des nombres, en Go, Python et JavaScript.

## 2026.08.12
Version : **1.1.0**

La liste de valeurs autorisées `values` sur les colonnes est désormais appliquée de manière cohérente — et uniquement là où cela a du sens — dans les générateurs SQL, le matcher en mémoire et le validateur. Voir [Liste de valeurs autorisées](/fr/syntax/values/#liste-de-valeurs-autorisées) pour la sémantique complète.

Changements de comportement :

- **Les listes `in` / `not in` sont validées contre la liste de valeurs autorisées.** Chaque élément de liste sur une colonne dotée d'une liste de valeurs autorisées est vérifié lors de la génération SQL ; un élément hors liste échoue désormais avec `unknown value` au lieu de correspondre silencieusement à zéro ligne. Les éléments null et les références de colonne sont exemptés. Les requêtes qui généraient auparavant du SQL avec des éléments de liste mal orthographiés seront désormais rejetées.
- **Le matcher en mémoire applique la liste de valeurs autorisées.** Lors de l'évaluation avec un schéma dont les colonnes déclarent `values`, une valeur `=` / `!=` ou un élément de liste `in` hors liste lève `unknown value` (auparavant l'évaluation se faisait silencieusement, en rupture de parité avec les générateurs). L'évaluation sans schéma est inchangée.
- **Nouveau diagnostic du validateur `value_not_allowed`.** `diagnose()` émet désormais une erreur positionnée lorsqu'une valeur d'égalité ou un élément de liste `in` se trouve en dehors de la liste de valeurs autorisées de la colonne. Les ponts de schéma dialecte-vers-core (`ToFlyQLSchema` / `toFlyQLSchema`) transportent désormais `values`, de sorte que les schémas pontés participent au diagnostic.

Pour désactiver cette application sur une colonne, retirez sa liste `values` du schéma.

Corrections de bugs :

- **`= null` fonctionne sur les colonnes dotées d'une liste de valeurs autorisées.** Null est un prédicat de présence, pas une valeur de domaine : `col = null` / `col != null` sur une colonne dotée d'une liste de valeurs autorisées `values` génèrent désormais `IS NULL` / `IS NOT NULL` au lieu d'échouer avec `unknown value`.
- **Les motifs ne sont plus vérifiés contre la liste de valeurs autorisées.** Les motifs `like` / `ilike` / `~` / `!~` sur les colonnes dotées d'une liste de valeurs autorisées génèrent normalement ; auparavant, tout motif non littéralement présent dans la liste était rejeté, rendant impossible la correspondance de motifs sur ces colonnes.
- **Le générateur PostgreSQL de Go résout les références de colonne à droite avant la vérification de la liste de valeurs autorisées.** `col = other_column` sur une colonne dotée d'une liste de valeurs autorisées génère désormais une comparaison colonne à colonne sur tous les générateurs ; auparavant, le générateur PostgreSQL de Go la rejetait avec `unknown value` alors que ClickHouse et StarRocks l'acceptaient.

Documentation :

- Nouvelle section [Liste de valeurs autorisées](/fr/syntax/values/#liste-de-valeurs-autorisées) et une note [NOT IN et NULL SQL](/fr/syntax/lists/#not-in-et-null-sql) sur la logique à trois valeurs, dans les 11 locales.

## 2026.07.21
Version : **1.0.2**

Corrections de bugs :

- **Offsets de caractères cohérents pour les entrées non ASCII.** Le parseur parcourt désormais l'entrée par point de code Unicode dans les trois langages (Go parcourt en `[]rune`, JavaScript en `Array.from(text)`), de sorte que les offsets `Range` avancent d'un pas par caractère, quelle que soit la largeur en octets ou en UTF-16. Auparavant, le cyrillique et d'autres caractères multi-octets ou astraux désynchronisaient les offsets entre les ports Go, JavaScript et Python.
- **Offsets de tokens en points de code dans `tokenize()`.** `tokenize()` rapporte désormais `start`/`end` comme des offsets en points de code Unicode dans chaque langage, identiques entre Python, Go et JavaScript pour toute entrée. Auparavant, Go émettait des étendues de tokens en largeur d'octets et JavaScript des étendues en unités de code UTF-16 pour les caractères non ASCII (et astraux), brisant l'invariant d'offsets sans trous.
- **Échappement de chaînes PostgreSQL valide.** Le générateur PostgreSQL émet désormais des littéraux de chaîne avec échappement (`E'...'`) pour les valeurs contenant des échappements par barre oblique inverse tels que des guillemets ou des sauts de ligne. Un littéral simple `'...'` traite les barres obliques inverses littéralement sous `standard_conforming_strings` (le défaut), ce qui pouvait produire du SQL invalide ; les valeurs ne nécessitant aucun échappement sont toujours rendues comme un simple `'...'`.

## 2026.05.08
Version : **1.0.0**

Première publication publique.
