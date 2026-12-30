# Security Policy

## Supported Versions

FlyQL is pre-1.0. Security fixes are applied to the **latest release only** across all language implementations (Go, Python, JavaScript).

| Package              | Supported version |
| -------------------- | ----------------- |
| `flyql` (Python)     | latest            |
| `flyql` (Go module)  | latest            |
| `flyql` (JS)         | latest            |

Older releases do not receive backports.

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Use [GitHub's private vulnerability reporting](https://github.com/iamtelescope/flyql/security/advisories/new) to submit your report. This ensures the details stay confidential until a fix is available.

### What to include

- Description of the vulnerability
- Steps to reproduce (a minimal FlyQL expression and configuration that triggers the issue)
- Which language implementation is affected (Go, Python, JavaScript, or all)
- Impact assessment if you have one

### What to expect

- **Acknowledgement** within 7 days
- We will work with you to understand and validate the issue
- A fix will be developed privately and released as a patch
- You will be credited in the release notes unless you prefer otherwise

### Scope

The following are considered in-scope:

- SQL injection bypasses — any FlyQL expression that produces unsafe SQL output
- AST manipulation that circumvents validation or filtering rules
- Denial of service via crafted expressions (e.g., catastrophic backtracking in regex handling)
- Vulnerabilities in any of the language implementations (Go, Python, JavaScript)

*Note on matcher regex safety (Python).* The Python matcher's RE2-backed regex/LIKE evaluation is provided by the `[re2]` extra (`pip install flyql[re2]`). Without the extra, all regex and LIKE evaluations raise `ERR_RE2_MISSING` — there is **no** silent fallback to `re` (which accepts backreferences and lookahead) by design. Downstream integrators relying on RE2's catastrophic-backtracking guarantees must install the extra and pin `google-re2>=1.1`. Go uses stdlib `regexp` (RE2 semantics, always available).

*Note on matcher regex safety (JavaScript).* The JavaScript matcher has no default regex engine for the `~` and `!~` operators, because the built-in `RegExp` backtracks and is not safe for untrusted patterns. The host selects the engine with the `regexEngine` option of `match()` / `Evaluator`. Without it, those two operators throw `regex_engine_missing` — there is **no** silent fallback to `RegExp`. Pass an RE2 implementation (for example `RE2JS` from the `re2js` package) for linear-time matching; FlyQL has no dependency on it. `regexEngine: 'native'` is the opt-out that selects `RegExp`: a service that sets it and evaluates untrusted patterns is exposed to catastrophic backtracking. The JavaScript `LIKE` / `ILIKE` operators do not use a regex engine. Their matcher does not backtrack and needs linear work for almost all patterns. The one kind of pattern that can need more (a part with literal text and `_` between two `%`) has a work limit: after `maxLikeSteps` character comparisons (default 10,000,000) the matcher throws `like_work_limit_exceeded`. `maxLikeSteps: 0` is the opt-out that removes the limit.

*Note on input length.* The parsers do work and allocate memory in proportion to the length of the input, and FlyQL sets no maximum length. A service that accepts queries from untrusted users should limit the length of the query text and of the column list before it calls a parser.

*Note on query complexity.* The query parser has three limits, so that the recursive functions that read the tree (SQL generation, `diagnose`, parameter binding, matching) cannot use all of the stack: a maximum of 128 levels of parentheses (`max_depth` / `maxDepth` / `MaxDepth`, errno 78), a maximum of 512 conditions in one query (`max_conditions` / `maxConditions` / `MaxConditions`, errno 79), and a maximum of 100 transformers of one key (`max_transformers` / `maxTransformers` / `MaxTransformers`, errno 81; errno 22 in a column list). A host can set each limit on a `Parser` instance; zero or less removes the limit. Do not remove a limit for input from untrusted users. A tree that the host builds in code does not go through the parser and has no such limit.

Out of scope:

- Bugs in third-party dependencies (report these upstream, but let us know if they affect FlyQL)
- Issues in the documentation site or playground that do not expose user data
