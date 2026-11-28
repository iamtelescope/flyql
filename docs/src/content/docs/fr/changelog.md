---
title: Journal des modifications
---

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
