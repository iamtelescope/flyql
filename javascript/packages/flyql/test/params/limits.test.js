import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { performance } from 'perf_hooks'
import {
    ColumnRef,
    ColumnSchema,
    Modifier,
    bindParams,
    defaultModifierRegistry,
    diagnose,
    parameters,
    parse,
} from '../../src/index.js'
import * as columnsPackage from '../../src/columns/index.js'
import * as clickhouse from '../../src/generators/clickhouse/index.js'
import * as postgresql from '../../src/generators/postgresql/index.js'
import * as starrocks from '../../src/generators/starrocks/index.js'
import { Evaluator, Record } from '../../src/matcher/index.js'
import { DIR, firstExpression, loadCases, withMarkers } from './helpers.js'

const SMALL = 10_000
const FACTOR = 8

function bestTime(run) {
    let best = Infinity
    for (let i = 0; i < 5; i++) {
        const start = performance.now()
        run()
        best = Math.min(best, performance.now() - start)
    }
    return best
}

// Linear work gives a ratio near 8, quadratic work a ratio near 64. A busy
// machine can slow down one measurement, so one good attempt is a proof.
function expectLinear(prepare) {
    const small = prepare(SMALL)
    const large = prepare(SMALL * FACTOR)
    let ratio = Infinity
    for (let i = 0; i < 4 && ratio > FACTOR * 3; i++) ratio = bestTime(large) / Math.max(bestTime(small), 0.05)
    expect(ratio).toBeLessThan(FACTOR * 3)
}

const interpolate = { interpolate: true }
const BINDS = [
    {
        name: 'filter',
        bind: (text, params) => {
            const root = parse(`a = '${text}'`).root
            return firstExpression(bindParams(root, params, interpolate)).value
        },
    },
    {
        name: 'columns',
        bind: (text, params) => {
            const cols = columnsPackage.parse(`a|f('${text}')`, { transformers: true })
            columnsPackage.bindParams(cols, params, interpolate)
            return cols[0].transformers[0].arguments[0]
        },
    },
]

describe.each(BINDS)('the limits of templates: $name', ({ bind }) => {
    it('has a limit of references', () => {
        expect(bind('${x}'.repeat(1000), { x: 'ab' })).toBe('ab'.repeat(1000))
        expect(() => bind('${x}'.repeat(1001), { x: '' })).toThrow('too many template references: the limit is 1000')
    })

    it('has a limit of text, in code points', () => {
        const x = '😀'.repeat(100_000)
        expect(bind('y' + '${x}'.repeat(10), { x }) === 'y' + x.repeat(10)).toBe(true)
        expect(() => bind('${x}'.repeat(10) + '${y}', { x, y: 'a' })).toThrow(
            'template values are too long: the limit is 1000000 characters',
        )
    })
})

describe('the cost of a bind', () => {
    it('has limits for the full query', () => {
        const query = Array(4)
            .fill(`a = '${'${x}'.repeat(251)}'`)
            .join(' or ')
        expect(() => bindParams(parse(query).root, { x: '' }, interpolate)).toThrow('too many template references')
        const modifiers = defaultModifierRegistry()
        modifiers.register(new Modifier('csv', true, (value) => value.join(',')))
        expect(() =>
            bindParams(
                parse("a in ['${x:csv}', '${x:csv}']").root,
                { x: ['a'.repeat(600_000)] },
                { interpolate: true, modifiers },
            ),
        ).toThrow('template values are too long')
    })

    it.each(['=', 'like', '~'])('is linear for a long value: %s', (operator) => {
        expectLinear((n) => {
            const params = { x: '\\'.repeat(n), y: '!' }
            return () => bindParams(parse(`a ${operator} '${'${x}z${y}'}'`).root, params, interpolate)
        })
    })

    it('is linear for the positions of the parameters', () => {
        expectLinear((n) => {
            const root = parse(`a = '${'é${x}'.repeat(n / 5)}'`).root
            return () => parameters(root, interpolate)
        })
    })
})

const deepPath = (n) => 'b' + '.x'.repeat(n / 10)
const DIALECTS = [
    { name: 'clickhouse', module: clickhouse, text: 'String', json: 'JSON' },
    { name: 'postgresql', module: postgresql, text: 'text', json: 'jsonb' },
    { name: 'starrocks', module: starrocks, text: 'STRING', json: 'JSON' },
]

describe('a deep path', () => {
    it.each(DIALECTS)('is linear in SQL: $name', ({ module, text, json }) => {
        const columns = {
            a: module.newColumn({ name: 'a', type: text }),
            b: module.newColumn({ name: 'b', type: json }),
        }
        for (const query of [(p) => `a = ${p}`, (p) => `${p} = 'q'`]) {
            expectLinear((n) => {
                const root = parse(query(deepPath(n))).root
                return () => module.generateWhere(root, columns)
            })
        }
    })

    it('is linear in the matcher', () => {
        const columns = ColumnSchema.fromPlainObject({ a: { type: 'string' }, b: { type: 'json' } })
        const evaluator = new Evaluator({ columns })
        const record = new Record({ a: 'h', b: {} })
        expectLinear((n) => {
            const root = parse(`a = ${deepPath(n)}`).root
            return () => evaluator.evaluate(root, record)
        })
    })

    it.each(DIALECTS)('finds the longest name: $name', ({ module, text }) => {
        const long = 'b' + '.x'.repeat(9)
        const columns = {}
        ;['b', 'b.x', long].forEach((name, i) => {
            columns[name] = module.newColumn({ name, type: text, rawIdentifier: `c${i}` })
        })
        expect(module.generateWhere(parse(`b = ${long}`).root, columns)).toBe('c0 = c2')
    })
})

describe('the names of parameters', () => {
    const read = (query, get) => {
        try {
            return get(firstExpression(parse(query).root))
        } catch (err) {
            return err.errno
        }
    }
    const names = ['x', '_x1', 'X_9', '1', '12', '0', '00', '1a', 'имя', 'xé', 'é1', '١', '1١', 'x-y', 'x.y', '', 'ª']

    it.each([...names, 'x²', '名', 'x\u200d'])('have one rule for a value and an argument: %s', (name) => {
        for (const form of [`$${name}`, `\${${name}}`]) {
            const value = read(`a = ${form}`, (expr) => expr.value)
            expect(read(`a|f(${form}) = 1`, (expr) => expr.key.transformers[0].arguments[0])).toEqual(value)
        }
    })
})

describe('diagnose after the bind', () => {
    const { schema } = JSON.parse(fs.readFileSync(path.join(DIR, 'diagnose.json'), 'utf-8'))

    it.each(loadCases('diagnose'))('$name', (testCase) => {
        const root = parse(testCase.input).root
        bindParams(root, withMarkers(testCase.params))
        const found = diagnose(root, ColumnSchema.fromPlainObject(schema))
        expect(found.map((d) => [d.code, d.range.start, d.range.end])).toEqual(testCase.expected_codes)
    })
})

describe('the limits of parameter values', () => {
    const bind = (query, params, options) => bindParams(parse(query).root, params, options)

    it.each([false, true])('has a limit of list items, interpolate: %s', (interpolate) => {
        const message = 'too many items in list parameters: the limit is 100000'
        const x = Array(50_000).fill(0)
        expect(() => bind('a in $x', { x: [...x, ...x] }, { interpolate })).not.toThrow()
        expect(() => bind('a in $x or a not in $x', { x }, { interpolate })).not.toThrow()
        expect(() => bind('a in $x', { x: [...x, ...x, 0] }, { interpolate })).toThrow(message)
        expect(() => bind('a in $x or a not in $x or b in $x', { x }, { interpolate })).toThrow(message)
        expect(() => bind('a in $x or a not in $y or b in $z', { x, y: x, z: [0] }, { interpolate })).toThrow(message)
    })

    it('counts the list items of a template', () => {
        const message = 'too many items in list parameters: the limit is 100000'
        const modifiers = defaultModifierRegistry()
        let calls = 0
        modifiers.register(new Modifier('count', true, (value) => ++calls && String(value.length)))
        const x = Array(20_000).fill(1)
        const options = { interpolate: true, modifiers }
        const uses = (count) => "'" + '${x:count}'.repeat(count) + "'"
        expect(() => bind(`a = ${uses(5)}`, { x }, options)).not.toThrow()
        expect(() => bind(`a = ${uses(4)} or b in $x`, { x }, options)).not.toThrow()
        calls = 0
        expect(() => bind(`a = ${uses(6)}`, { x }, options)).toThrow(message)
        expect(() => bind(`a in $x or b = ${uses(5)}`, { x }, options)).toThrow(message)
        expect(calls).toBe(9)
        const columns = columnsPackage.parse(`a|f(${uses(6)})`, { transformers: true })
        expect(() => columnsPackage.bindParams(columns, { x }, options)).toThrow(message)
    })

    it('has a limit of column names', () => {
        const ref = new ColumnRef('j.' + 'k'.repeat(100_000))
        for (const [query, x] of [
            ['a = $x', ref],
            ['a in $x', [ref]],
        ]) {
            const text = Array(101).fill(query).join(' or ')
            expect(() => bind(text, { x })).toThrow('parameter values are too long')
        }
    })

    it('has a limit of text, in code points', () => {
        const message = 'parameter values are too long: the limit is 10000000 characters'
        const params = { x: '😀'.repeat(1_000_000), y: 'a', z: ['a'] }
        const query = Array(10).fill('a = $x').join(' or ')
        expect(() => bind(query, params, { allowUnused: true })).not.toThrow()
        for (const extra of ['a = $y', 'a in $z', 'a in [$y]', 'a|f($y) = 1']) {
            expect(() => bind(`${query} or ${extra}`, params, { allowUnused: true })).toThrow(message)
        }
    })
})

describe('the limits of transformers', () => {
    // The longest chain of casts that each dialect accepts.
    it.each([
        { module: clickhouse, type: 'String', casts: Array(6).fill('float') },
        { module: postgresql, type: 'text', casts: Array(3).fill('float') },
        { module: starrocks, type: 'STRING', casts: Array(4).fill('float') },
        { module: postgresql, type: 'text', casts: ['int', 'tofloat', 'float'] },
    ])('has a limit of casts: $type $casts', ({ module, type, casts }) => {
        const message = 'too many transformers: the SQL has the column more than 100 times'
        const columns = { a: module.newColumn({ name: 'a', type }) }
        const chain = ['a', ...casts].join('|')
        for (const value of ['a|float', chain]) {
            expect(module.generateWhere(parse(`${value} = 0`).root, columns)).toBeTruthy()
            expect(module.generateSelect(value, columns).sql).toBeTruthy()
        }
        // Without the limit, the last chain does not end.
        for (const value of [`${chain}|toint|tofloat`, chain + '|float'.repeat(90)]) {
            for (const query of [`${value} = 0`, `${value} in [1]`, value, `not ${value}`]) {
                expect(() => module.generateWhere(parse(query).root, columns)).toThrow(message)
            }
            expect(() => module.generateSelect(value, columns)).toThrow(message)
        }
    })

    it('has a limit for the full statement', () => {
        const message = 'transformers make too much SQL: the limit is 1000000 characters'
        const columns = (rawIdentifier) => ({ a: postgresql.newColumn({ name: 'a', type: 'text', rawIdentifier }) })
        const where = (count) => parse(Array(count).fill('a|float|float|float = 0').join(' or ')).root
        expect(postgresql.generateWhere(where(150), columns()).length).toBeLessThan(1_000_000)
        expect(() => postgresql.generateWhere(where(250), columns())).toThrow(message)
        expect(() => postgresql.generateWhere(where(10), columns('x'.repeat(2000)))).toThrow(message)
        // A bare condition and `not has` write the chain two times.
        const repeated = (condition, count) => parse(Array(count).fill(condition).join(' or ')).root
        const long = columns('x'.repeat(2000))
        expect(postgresql.generateWhere(repeated('a|float|float = 0', 20), long)).toBeTruthy()
        for (const form of ['CHAIN', 'not CHAIN', "CHAIN not has 'x'"]) {
            const condition = form.replace('CHAIN', 'a|float|float')
            expect(postgresql.generateWhere(repeated(condition, 10), long)).toBeTruthy()
            expect(() => postgresql.generateWhere(repeated(condition, 20), long)).toThrow(message)
            const copies = parse(form.replace('CHAIN', 'a|float|float|float')).root
            expect(() => postgresql.generateWhere(copies, columns())).toThrow('more than 100 times')
        }
        const select = Array(250).fill('a|float|float|float').join(', ')
        expect(() => postgresql.generateSelect(select, columns())).toThrow(message)
    })
})

describe('limits of transformers', () => {
    const casts = '|float'.repeat(6)

    it.each([
        // `!~` on a path of a JSON column writes the chain two times.
        ['JSON', `j.x${casts} ~ 'v'`, null],
        ['JSON', `j.x${'|float'.repeat(5)} !~ 'v'`, null],
        ['JSON', `j.x${casts} !~ 'v'`, 'more than 100 times'],
        // A cast of a path of a JSON text column writes the path three times.
        ['jsonstring', `j.${'x'.repeat(5000)}${casts} = 1`, null],
        ['jsonstring', `j.${'x'.repeat(15_000)}${casts} = 1`, 'transformers make too much SQL'],
        ['jsonstring', `j.'${"\\'".repeat(5000)}'${casts} = 1`, 'transformers make too much SQL'],
    ])('counts the SQL of a JSON path: %s %.20s', (type, query, message) => {
        const columns = { j: clickhouse.newColumn({ name: 'j', type }) }
        const run = () => clickhouse.generateWhere(parse(query).root, columns)
        if (message) expect(run).toThrow(message)
        else expect(run()).toBeTruthy()
    })

    it.each([{}, { maxTransformers: undefined }, { maxTransformers: null }])(
        'has a default in columns: %j',
        (limit) => {
            const capabilities = { transformers: true, ...limit }
            expect(columnsPackage.parse('a' + '|upper'.repeat(100), capabilities)).toHaveLength(1)
            expect(() => columnsPackage.parse('a' + '|upper'.repeat(101), capabilities)).toThrow('exceeded (100)')
        },
    )
})

describe('names that differ in case', () => {
    const NAME = { type: 'string', values: ['only'] }
    const OTHER = { type: 'string' }

    it.each([[{ Name: NAME, name: OTHER }], [{ name: OTHER, Name: NAME }]])('are different columns: %j', (fields) => {
        const first = ColumnSchema.fromPlainObject({ ...fields, user: { type: 'struct', children: fields } })
        const plain = Object.entries(first.columns).map(([name, column]) => [name, column.asPlainObject()])
        for (const schema of [first, ColumnSchema.fromPlainObject(Object.fromEntries(plain))]) {
            const codes = (query, params = {}) => {
                const root = parse(query).root
                bindParams(root, params)
                return diagnose(root, schema).map((d) => d.code)
            }
            for (const prefix of ['', 'user.']) {
                for (const [name, count] of [
                    ['Name', 1],
                    ['name', 0],
                ]) {
                    expect(codes(`${prefix}${name} = $x`, { x: 'z' })).toHaveLength(count)
                    expect(codes(`${prefix}${name} = 'z'`)).toHaveLength(count)
                    expect(codes(`${prefix}${name} in $x`, { x: ['z'] })).toHaveLength(count)
                    expect(codes(`${prefix}${name} in ['z']`)).toHaveLength(count)
                }
                expect(codes(`${prefix}NAME = 'z'`)).toEqual(['unknown_column'])
            }
        }
    })

    it.each(['a = $x', 'a in [$x]'])('are different in the matcher: %s', (query) => {
        const columns = ColumnSchema.fromPlainObject({
            a: { type: 'string' },
            user: { type: 'struct', children: { Name: { type: 'string' } } },
        })
        const record = new Record({ a: 'secret', user: { Name: 'public', name: 'secret' } })
        const run = (name) => {
            const root = bindParams(parse(query).root, { x: new ColumnRef(name) })
            return new Evaluator({ columns }).evaluate(root, record)
        }
        expect(run('user.Name')).toBe(false)
        expect(() => run('user.name')).toThrow('unknown column: user.name')
    })
})
