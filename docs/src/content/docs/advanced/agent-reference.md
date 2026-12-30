---
title: Reference for AI Agents
description: A compact, versioned FlyQL reference that a host gives to a language model
---

A language model does not know FlyQL. Without a reference it writes SQL or LogQL and gets parse errors. Each FlyQL package has a compact reference, written for a model, that a host can return from a tool (for example an MCP tool) or put into a prompt.

- The text is embedded in the package. It describes the FlyQL version that the host uses, and it needs no network call.
- The text is the same in Python, JavaScript and Go.
- Each example in the text is parsed by the tests of the three parsers, and a size limit is kept by a test.

## Get the text

**Python**

```python
from flyql import reference, reference_section, REFERENCE_SECTION_IDS

text = reference()                    # the full reference
dates = reference_section("dates")    # the header and one section
```

**JavaScript**

```javascript
import { reference, referenceSection, REFERENCE_SECTION_IDS } from 'flyql'

const text = reference()
const dates = referenceSection('dates')
```

**Go**

```go
import flyql "github.com/iamtelescope/flyql/golang/v3"

text := flyql.Reference()
dates, err := flyql.ReferenceSection("dates")
```

An unknown section id raises `ValueError` (Python), throws an `Error` (JavaScript), or returns an error (Go).

## Sections

The section ids are part of the public API.

| Id        | Content                                                                     |
| --------- | --------------------------------------------------------------------------- |
| `filter`  | The filter syntax: keys, operators, values, lists, boolean logic, mistakes   |
| `columns` | The columns expression: columns, transformers, aliases, renderers           |
| `dates`   | Date and time values, and the temporal functions                            |
| `errors`  | Parse errors and validator codes, each with what to change                  |

The full text is approximately 9 KB. A section call returns the header and one section, so a model can ask for only the part that it needs.

## Custom transformers

The `columns` section lists the built-in transformers. If the host has a [custom transformer registry](/advanced/custom-transformers/), pass it, and the text lists the transformers of that registry: name, argument types, input type, output type and description.

```python
text = reference(registry)
```

```javascript
const text = reference(registry)
```

```go
text := flyql.Reference(flyql.ReferenceOptions{TransformerRegistry: registry})
```

The examples follow the registry. An example that uses a transformer that the registry does not have, such as `message|len > 100` for a registry with no `len`, is not in the text. Thus the model does not learn a transformer that the host refuses.

### Different transformers for filters and for columns

A host can have one set of transformers for filters and a larger set for columns, for example transformers that only change the display. Pass the two registries: the first is the registry for filters, the second is the registry for columns expressions.

```python
text = reference(filter_registry, columns_registry=columns_registry)
```

```javascript
const text = reference(filterRegistry, { columnsRegistry })
```

```go
text := flyql.Reference(flyql.ReferenceOptions{
    TransformerRegistry:        filterRegistry,
    ColumnsTransformerRegistry: columnsRegistry,
})
```

The list then has the transformers of the two registries. A transformer that is in only one registry has a mark at the end of its line: `Not valid in a filter.` or `Not valid in a columns expression.`. The examples of the `filter` section follow the registry for filters, and the examples of the `columns` section follow the registry for columns.

## What the host adds

FlyQL does not know the schema of the host. Add these to the text that the model gets:

- the column names and types;
- which renderers exist, if columns expressions can use them;
- rules of the host, such as a required time filter.

## On the docs site

The same text, for the latest release, is at [`/llms-full.txt`](/llms-full.txt). A short index is at [`/llms.txt`](/llms.txt).
