import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { analyzeExpressions } from '../src/server/traceExpressions.js';
import { buildVariableTraceIndex } from '../src/utils/variableTrace.js';

test('CLM final statement terminators preserve references, comment behavior and original source locations', async () => {
    const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-expression-terminators.json', import.meta.url), 'utf8'));
    const results = await analyzeExpressions(fixture.cases.map(({ code, additionalCode }) => ({ code, additionalCode })));
    for (const [i, result] of results.entries()) {
        const sample = fixture.cases[i];
        if (!sample.clmAccepted) {
            assert.ok(result.diagnostics.some(issue => issue.code === 'expression-syntax'), sample.name);
            if (sample.additionalCode) {
                assert.ok(result.diagnostics.every(issue => issue.part === 'additionalCode'), sample.name);
                assert.equal(result.references[0].value, 'A');
                assert.equal(result.references[0].offset, sample.code.indexOf('GetVariableValue'));
            }
            continue;
        }
        assert.deepEqual(result.diagnostics, [], sample.name);
        const expectedReferences = sample.name === 'literal without semicolon' ? 0 : 1;
        assert.equal(result.references.length, expectedReferences, sample.name);
        for (const ref of result.references) {
            assert.equal(ref.value, 'A', sample.name);
            assert.equal(ref.access, 'read', sample.name);
            assert.equal(ref.part, 'code', sample.name);
            const source = sample.code.includes('GetVariableValue') ? 'GetVariableValue' : '_context.Variables';
            assert.equal(ref.offset, sample.code.indexOf(source), sample.name);
        }
    }
});

test('live CLM expression cases retain unresolved effects without invented workflow writes', async () => {
    const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-expression-effects.json', import.meta.url), 'utf8'));
    const results = await analyzeExpressions(fixture.expressions.map(({ code, additionalCode = '' }) => ({ code, additionalCode })));
    for (const [i, result] of results.entries()) {
        const sample = fixture.expressions[i];
        const effects = result.references.filter((reference) => reference.access === 'unknown');
        assert.equal(effects.length, 1, sample.name);
        assert.equal(effects[0].value, 'Payload', sample.name);
        assert.equal(effects[0].operation, sample.operation, sample.name);
        assert.equal(effects[0].conditional, sample.conditional, sample.name);
        if (sample.referenceText) assert.equal(effects[0].offset, sample.code.indexOf(sample.referenceText), sample.name);
        assert.ok(result.references.every((reference) => !['write', 'readwrite'].includes(reference.access)), sample.name);
        assert.deepEqual(result.diagnostics, [], 'Local binding failures must not masquerade as CLM compiler diagnostics.');
        assert.ok(!JSON.stringify(result).includes('changed'), 'Source values must stay out of analysis output.');
    }
    assert.equal(results[3].references[0].access, 'read', 'Reading the value before its later mutation must remain visible.');
});

test('invalid operations are unresolved across operators and wrappers while independent reads remain intact', async () => {
    const failures = [
        'return _context.XmlVariables["A"].ValueString - 1;',
        'return checked(_context.XmlVariables["A"].ValueString).Missing;',
        'return unchecked(_context.XmlVariables["A"].ValueString).Missing;',
        'return !_context.XmlVariables["A"].ValueString;',
        'return _context.XmlVariables["A"].ValueString ? 1 : 0;',
        'return GetVariableValue("A") - 1;',
    ];
    const valid = [
        'return checked(_context.XmlVariables["A"].ValueString).Length;',
        'return _context.XmlVariables["A"].ValueString + "x";',
        'return _context.XmlVariables["A"].ValueString == "x";',
        'return GetVariableValue("A").Length + 1;',
    ];
    const expressions = [...failures, ...valid].map((code) => ({ code: 'var independent = GetVariableValue("B"); ' + code, additionalCode: '' }));
    const results = await analyzeExpressions(expressions);
    for (const [i, result] of results.entries()) {
        assert.equal(result.references.find((ref) => ref.value === 'B').access, 'read');
        const affected = result.references.find((ref) => ref.value === 'A');
        assert.equal(affected.access, i < failures.length ? 'unknown' : 'read', expressions[i].code);
        assert.equal(affected.operation, i < failures.length ? 'unresolved' : undefined, expressions[i].code);
        assert.deepEqual(result.diagnostics, []);
    }
});

for (const [name, file] of [
    ['live CLM value types and value-flow cases', 'clm-expression-value-flow.json'],
    ['live CLM value-copy regression cases', 'expression-copy-flow.json'],
    ['live CLM scope and source regression cases', 'clm-expression-source-scope.json'],
    ['live CLM callable and getter cases', 'clm-expression-callable-effects.json'],
    ['live CLM delegate storage and scalar-copy cases', 'clm-expression-storage-effects.json'],
    ['live CLM container population and XML selection cases', 'clm-expression-container-effects.json'],
    ['live CLM copied members and callable boundaries', 'clm-expression-boundary-effects.json'],
    ['live CLM storage lifetime and distinct instances', 'clm-expression-storage-lifetime.json'],
    ['standalone control flow and stored values', 'expression-control-flow.json'],
    ['standalone generic helpers and ordered storage', 'expression-generic-storage.json'],
    ['standalone container operations and helper fields', 'expression-container-operations.json'],
    ['standalone member snapshots and compound targets', 'expression-alias-boundaries.json'],
    ['standalone nested receivers, method groups and tuple snapshots', 'expression-nested-storage.json'],
    ['tuple projections and captured locals', 'expression-projections-and-closures.json'],
    ['callback reachability and returned closures', 'expression-callback-reachability.json'],
    ['callback invocation order and returned delegates', 'expression-callback-invocation.json'],
]) test(`${name} preserve effects and unresolved locations`, async () => {
    const fixture = JSON.parse(fs.readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8'));
    const results = await analyzeExpressions(fixture.expressions.map(({ code, additionalCode = '' }) => ({ code, additionalCode })));
    for (const [i, result] of results.entries()) {
        const sample = fixture.expressions[i];
        const expected = sample.expected;
        assert.equal(result.references.filter((ref) => ref.access === 'read').length, expected.reads, sample.name);
        assert.ok(result.references.every((ref) => ref.value === 'Payload' && !['write', 'readwrite'].includes(ref.access)), sample.name);
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.equal(effects.length, expected.operation ? 1 : 0, sample.name);
        if (expected.operation) {
            assert.equal(effects[0].operation, expected.operation, sample.name);
            assert.equal(effects[0].conditional, expected.conditional, sample.name);
            assert.equal(effects[0].offset, sample.code.indexOf(expected.referenceText), sample.name);
        }
        const diagnosticTexts = expected.diagnosticTexts || (expected.diagnostic ? [expected.diagnosticText || expected.referenceText] : []);
        assert.deepEqual(result.diagnostics.map((issue) => [issue.code, issue.part, issue.offset, issue.access]),
            diagnosticTexts.map(text => [expected.diagnostic, expected.referencePart || 'code', sample[expected.referencePart || 'code'].indexOf(text), 'unknown']), sample.name);
        assert.ok(!JSON.stringify(result).includes('<Root/>'), 'Source values stay out of analysis output.');
    }
});

test('assignment results and switch-statement aliases respect conversion, replacement and pattern boundaries', async () => {
    const setup = 'var input = (XmlDocument)_context.Variables["A"].Value; ';
    const cases = [
        ['XmlDocument first, second; var alias = (first = (second = input)); alias.InnerXml = "x";', ['A'], []],
        ['XmlDocument first; var alias = (first = input); alias = new XmlDocument(); alias.InnerXml = "x";', [], []],
        ['switch (input) { case XmlDocument alias: alias.InnerXml = "x"; break; }', ['A'], [], true],
        ['switch (input) { case XmlDocument alias: alias = new XmlDocument(); alias.InnerXml = "x"; break; }', [], []],
        ['switch (input) { case { DocumentElement: var child }: child.InnerText = "x"; break; }', [], ['unresolved-value-source']],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: setup + code + ' return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.deepEqual(effects.map((ref) => ref.value), cases[i][1], cases[i][0]);
        assert.ok(effects.every((ref) => ref.operation === 'mutation' && ref.conditional === cases[i][3]), cases[i][0]);
        assert.deepEqual(result.diagnostics.map((issue) => issue.code), cases[i][2], cases[i][0]);
    }
    const [converted] = await analyzeExpressions([{ code: setup + 'Copy target; var result = (target = input); result.Text = "x"; return null;',
        additionalCode: 'class Copy { public string Text; public static implicit operator Copy(XmlDocument value) => new Copy(); }' }]);
    assert.ok(converted.references.filter((ref) => ref.access === 'unknown').every((ref) => ref.operation === 'call'));
    assert.deepEqual(converted.diagnostics, []);
});

test('helper field uses retain unresolved locations without inferring execution order or variable identity', async () => {
    const cases = [
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; this.Stored.InnerXml = "x"; return null;',
            additionalCode: 'XmlDocument Stored;', part: 'code', text: 'this.Stored' },
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; ((this.Stored)).InnerXml = "x"; return null;',
            additionalCode: 'XmlDocument Stored;', part: 'code', text: 'this.Stored' },
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; Mutate(); return null;',
            additionalCode: 'XmlDocument Stored; void Mutate() { Stored.InnerXml = "x"; }', part: 'additionalCode', text: 'Stored.InnerXml' },
        { code: 'void Store() { Stored = (XmlDocument)_context.Variables["A"].Value; } Store(); var copy = Stored; copy.InnerXml = "x"; return null;',
            additionalCode: 'XmlDocument Stored;', part: 'code', text: 'copy.InnerXml' },
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; Other = Stored; Other.InnerXml = "x"; return null;',
            additionalCode: 'XmlDocument Stored, Other;', part: 'code', text: 'Other.InnerXml' },
    ];
    const results = await analyzeExpressions(cases);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], cases[i].code);
        assert.deepEqual(result.diagnostics.map((issue) => [issue.code, issue.part, issue.offset]),
            [['unresolved-value-source', cases[i].part, cases[i][cases[i].part].indexOf(cases[i].text)]], cases[i].code);
    }
    const [unrelated] = await analyzeExpressions([{ code: 'Stored = new XmlDocument(); Stored.InnerXml = "x"; return null;', additionalCode: 'XmlDocument Stored;' }]);
    assert.deepEqual(unrelated, { references: [], diagnostics: [] });
});

test('computed results retain invalid-use locations without becoming aliases or contaminating unrelated values', async () => {
    const inputs = [
        'GetVariableValue("A") + "suffix"',
        'GetVariableValue("A").Trim()',
        'string.Concat(GetVariableValue("A"), "suffix")',
        '$"{GetVariableValue("A")}"',
        '(GetVariableValue("A") + "suffix").Trim()',
    ];
    const results = await analyzeExpressions(inputs.map((input) => ({
        code: `var value = ${input}; var copy = value; return copy.Missing;`, additionalCode: '',
    })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], inputs[i]);
        assert.deepEqual(result.diagnostics.map((issue) => issue.code), ['unresolved-value-use'], inputs[i]);
        assert.equal(result.diagnostics[0].offset, `var value = ${inputs[i]}; var copy = value; return `.length);
    }
    const codes = [
        'var value = GetVariableValue("A").Trim(); return value.Length;',
        'var value = GetVariableValue("A") + "x"; value = "new"; return value.Missing;',
        'var value = GetVariableValue("A").Trim(); var other = "unrelated"; return other.Missing;',
        'var value = GetVariableValue("A").Trim(); var copy = new XmlDocument(); copy.InnerXml = "x"; return null;',
    ];
    for (const result of await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })))) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']]);
        assert.deepEqual(result.diagnostics, []);
    }
});

test('built-in local updates do not acquire workflow effects or discard later invalid uses', async () => {
    const codes = [
        'var value = GetVariableValue("A"); value += "suffix"; return value;',
        'var value = GetVariableValue("A"); value += GetVariableValue("B"); return value;',
        'var value = (int)_context.Variables["A"].Value; value++; --value; value *= 2; return value;',
        'var value = (decimal)_context.Variables["A"].Value; value++; value += 1m; return value;',
        'var value = (int?)_context.Variables["A"].Value; value++; value ??= 1; return value;',
        'var value = GetVariableValue("A"); value += "suffix"; return value.ToUpper();',
    ];
    for (const [i, result] of (await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })))).entries()) {
        assert.ok(result.references.every((ref) => ref.access === 'read'), codes[i]);
        assert.deepEqual(result.references.map((ref) => ref.value), i === 1 ? ['A', 'B'] : ['A'], codes[i]);
        assert.deepEqual(result.diagnostics, [], codes[i]);
    }
    const invalid = 'var value = GetVariableValue("A"); value += "suffix"; return value.Missing;';
    const [result] = await analyzeExpressions([{ code: invalid, additionalCode: '' }]);
    assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']]);
    assert.deepEqual(result.diagnostics.map((issue) => [issue.code, issue.offset]), [['unresolved-value-use', invalid.indexOf('value.Missing')]]);
    const [coalesced] = await analyzeExpressions([{ code: 'var xml = (XmlDocument)_context.Variables["A"].Value; xml ??= new XmlDocument(); xml.InnerXml = "x"; return null;', additionalCode: '' }]);
    assert.deepEqual(coalesced.references.map((ref) => [ref.value, ref.access, ref.operation, ref.conditional]),
        [['A', 'read', undefined, undefined], ['A', 'unknown', 'mutation', true]]);
});

test('user operators, conversions, ref aliases and dynamic updates retain their unresolved effects', async () => {
    const cases = [
        { code: 'var value = (Counter)_context.Variables["A"].Value; value++; return value;',
            additionalCode: 'class Counter { public static Counter operator ++(Counter value) { return value; } }' },
        { code: 'var value = (Counter)_context.Variables["A"].Value; value += 1; return value;',
            additionalCode: 'class Counter { public static Counter operator +(Counter value, int amount) { return value; } }' },
        { code: 'dynamic value = _context.Variables["A"].Value; value++; return value;', additionalCode: '' },
        { code: 'var values = (int[])_context.Variables["A"].Value; ref int value = ref values[0]; value++; return value;', additionalCode: '' },
    ];
    const results = await analyzeExpressions(cases);
    for (const [i, result] of results.entries()) {
        assert.ok(result.references.some((ref) => ref.access === 'unknown'), cases[i].code);
        assert.ok(result.references.every((ref) => ref.access !== 'write' && ref.access !== 'readwrite'));
    }
    assert.ok(results[3].diagnostics.some((issue) => issue.code === 'unresolved-value-source' && issue.offset === cases[3].code.indexOf('value++')));
});

test('arbitrary property and indexer results do not become aliases of their receiver', async () => {
    const setup = 'var value = (Container)_context.Variables["A"].Value; ';
    const tails = [
        'var copy = value.Fresh; copy.InnerXml = "x";',
        'value.Fresh.InnerXml = "x";',
        'var copy = value?.Fresh; copy.InnerXml = "x";',
        'var copy = value[0]; copy.InnerXml = "x";',
        'value[0].InnerXml = "x";',
        'var copy = value?[0]; copy.InnerXml = "x";',
    ];
    const results = await analyzeExpressions(tails.map((tail) => ({ code: setup + tail + ' return null;',
        additionalCode: 'class Container { public XmlDocument Fresh => new XmlDocument(); public XmlDocument this[int index] => new XmlDocument(); }',
    })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access, ref.operation]),
            [['A', 'read', undefined], ['A', 'unknown', 'call']], tails[i]);
        assert.equal(result.references[1].offset, setup.length + tails[i].indexOf('value'), tails[i]);
        assert.deepEqual(result.diagnostics, [], tails[i]);
    }
});

test('known framework properties remain reads without treating their results as aliases', async () => {
    const cases = [
        ['string', 'value[0]'],
        ['string', 'value?[0]'],
        ['string[]', 'value.Length'],
        ['string[,]', 'value.Rank + value.LongLength'],
        ['int?', 'value.HasValue'],
        ['int?', 'value.Value'],
        ['DateTime', 'value.Year'],
        ['DateTime', 'value.Date.Year'],
        ['DateTime?', 'value.Value.Year'],
        ['DateTimeOffset', 'value.Offset.TotalMinutes'],
        ['TimeSpan', 'value.TotalHours'],
    ];
    const expressions = cases.map(([type, result]) => ({
        code: `var value = (${type})_context.Variables["A"].Value; return ${result};`, additionalCode: '',
    }));
    expressions.push({ code: 'return _context.Variables["A"].ValueString[0];', additionalCode: '' });
    for (const [i, result] of (await analyzeExpressions(expressions)).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], expressions[i].code);
        assert.deepEqual(result.diagnostics, [], expressions[i].code);
    }
    const code = 'var value = (DateTime)_context.Variables["A"].Value; var year = value.Year; return year.Missing;';
    const [invalid] = await analyzeExpressions([{ code, additionalCode: '' }]);
    assert.deepEqual(invalid.references.map((ref) => [ref.value, ref.access]), [['A', 'read']]);
    assert.deepEqual(invalid.diagnostics.map((issue) => [issue.code, issue.offset]),
        [['unresolved-value-use', code.indexOf('year.Missing')]]);
});

test('verified DOM projections and array elements retain their source through property aliases', async () => {
    const setup = 'var xml = (XmlDocument)_context.Variables["A"].Value; ';
    const tails = [
        'var node = xml.DocumentElement; node.InnerText = "x";',
        'var node = xml.DocumentElement.FirstChild; node.InnerText = "x";',
        'var node = xml.DocumentElement.ParentNode; node.InnerText = "x";',
        'var node = xml.DocumentElement.OwnerDocument; node.InnerXml = "x";',
        'var node = xml.ChildNodes[0]; node.InnerText = "x";',
        'var node = xml.DocumentElement.Attributes[0]; node.Value = "x";',
        'var node = xml["Root"]; node.InnerText = "x";',
        'var node = xml?.DocumentElement; node.InnerText = "x";',
    ];
    for (const [i, result] of (await analyzeExpressions(tails.map((tail) => ({ code: setup + tail + ' return null;', additionalCode: '' })))).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access, ref.operation]),
            [['A', 'read', undefined], ['A', 'unknown', 'mutation']], tails[i]);
        assert.deepEqual(result.diagnostics, [], tails[i]);
    }
    const [array] = await analyzeExpressions([{ code: 'var values = (XmlDocument[])_context.Variables["A"].Value; var node = values[0]; node.InnerXml = "x"; return null;', additionalCode: '' }]);
    assert.deepEqual(array.references.map((ref) => [ref.value, ref.access, ref.operation]),
        [['A', 'read', undefined], ['A', 'unknown', 'mutation']]);
    assert.deepEqual(array.diagnostics, []);
    const [indexed] = await analyzeExpressions([{ code: setup + 'var node = xml?[_context.Variables["B"].ValueString]; node.InnerText = "x"; return null;', additionalCode: '' }]);
    assert.deepEqual(indexed.references.filter((ref) => ref.operation === 'mutation').map((ref) => ref.value), ['A']);
    assert.deepEqual(indexed.diagnostics, []);
});

test('struct field updates stay local while shared references and ref storage retain their effects', async () => {
    const additionalCode = 'struct Counter { public int Total; public Inner Nested; public XmlDocument Child; } struct Inner { public int Total; }';
    const setup = 'var value = (Counter)_context.Variables["A"].Value; ';
    const local = [
        'value.Total++; --value.Total; value.Total *= 2;',
        'value.Total = 4; value.Nested.Total++;',
        'var copy = value; copy.Nested.Total = 4;',
        'value.Child = new XmlDocument();',
        'value.Child ??= new XmlDocument();',
        'value.Child = new XmlDocument(); var child = value.Child; child.InnerXml = "x";',
        'value.Child = new XmlDocument(); value.Child.InnerXml = "x";',
    ];
    const cases = local.map((tail) => ({ code: setup + tail + ' return null;', additionalCode }));
    cases.push({ code: 'var values = (Counter[])_context.Variables["A"].Value; var value = values[0]; value.Total++; return null;', additionalCode });
    for (const [i, result] of (await analyzeExpressions(cases)).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], cases[i].code);
        assert.deepEqual(result.diagnostics, [], cases[i].code);
    }
    const shared = [
        setup + 'value.Child.InnerXml = "x"; return null;',
        setup + 'var child = value.Child; child.InnerXml = "x"; return null;',
        'var values = (Counter[])_context.Variables["A"].Value; values[0].Total++; return null;',
    ];
    for (const [i, result] of (await analyzeExpressions(shared.map((code) => ({ code, additionalCode })))).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access, ref.operation]),
            [['A', 'read', undefined], ['A', 'unknown', 'mutation']], shared[i]);
        assert.deepEqual(result.diagnostics, [], shared[i]);
    }
    const uncertain = [
        'var values = (Counter[])_context.Variables["A"].Value; ref var value = ref values[0]; value.Total++; return null;',
    ];
    for (const [i, result] of (await analyzeExpressions(uncertain.map((code) => ({ code, additionalCode })))).entries()) {
        assert.ok(result.references.filter((ref) => ref.access === 'unknown').every((ref) => ref.operation === 'argument'), uncertain[i]);
        assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source'), uncertain[i]);
    }
    const [custom] = await analyzeExpressions([{ code: 'var value = (Counter)_context.Variables["A"].Value; value.Total++; value.Number = 1; return null;',
        additionalCode: 'struct Counter { public Number Total; public int Number { get => 0; set {} } } class Number { public static Number operator ++(Number value) => value; }' }]);
    assert.equal(custom.references.filter((ref) => ref.access === 'unknown').length, 2);
    const [sharedScalar] = await analyzeExpressions([{ code: 'var values = (int[])_context.Variables["A"].Value; Mutate(ref values[0]); return null;',
        additionalCode: 'void Mutate(ref int value) { value++; }' }]);
    assert.ok(sharedScalar.references.some((ref) => ref.access === 'unknown' && ref.operation === 'argument'));
});

test('scalar casts, as expressions and whole-value patterns consistently detach copied values', async () => {
    const codes = [
        'var value = _context.Variables["A"].Value as int?; object copy = value; return copy.ToString();',
        'var value = (int?)_context.Variables["A"].Value; object copy = value; return copy.ToString();',
        'return (_context.Variables["A"].Value as int?).ToString();',
        'var raw = _context.Variables["A"].Value; if (raw is int value) return value.ToString(); return null;',
        'var raw = _context.Variables["A"].Value; switch (raw) { case int value: return value.ToString(); } return null;',
        'var raw = _context.Variables["A"].Value; return raw switch { int value => value.ToString(), _ => null };',
    ];
    for (const [i, result] of (await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })))).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], codes[i]);
        assert.deepEqual(result.diagnostics, [], codes[i]);
    }
    const reference = 'var raw = _context.Variables["A"].Value; if (raw is XmlDocument value) value.InnerXml = "x"; return null;';
    const invalid = 'var raw = _context.Variables["A"].Value; if (raw is int value) return value.Missing; return null;';
    const [shared, missing] = await analyzeExpressions([reference, invalid].map((code) => ({ code, additionalCode: '' })));
    assert.deepEqual(shared.references.map((ref) => [ref.value, ref.access, ref.operation, ref.conditional]),
        [['A', 'read', undefined, undefined], ['A', 'unknown', 'mutation', true]]);
    assert.deepEqual(shared.diagnostics, []);
    assert.deepEqual(missing.references.map((ref) => [ref.value, ref.access]), [['A', 'read']]);
    assert.deepEqual(missing.diagnostics.map((issue) => [issue.code, issue.offset]), [['unresolved-value-use', invalid.indexOf('value.Missing')]]);
});

test('auto-properties in struct copies preserve local updates and shared member references', async () => {
    const additionalCode = 'struct Box { public int Total { get; set; } public XmlDocument Child { get; set; } }';
    const setup = 'var value = (Box)_context.Variables["A"].Value; ';
    const cases = [
        ['value.Total++; value.Total += 2;', []],
        ['value.Child = new XmlDocument(); var child = value.Child; child.InnerXml = "x";', []],
        ['value.Child = new XmlDocument(); Box? optional = value; var child = optional?.Child; child.InnerXml = "x";', []],
        ['var child = value.Child; child.InnerXml = "x";', ['A']],
        ['value.Child.InnerXml = "x";', ['A']],
        ['var other = new Box(); other.Child = new XmlDocument(); var child = value.Child; child.InnerXml = "x";', ['A']],
    ];
    for (const [i, result] of (await analyzeExpressions(cases.map(([tail]) => ({ code: setup + tail + ' return null;', additionalCode })))).entries()) {
        assert.deepEqual(result.references.filter((ref) => ref.access === 'unknown').map((ref) => [ref.value, ref.operation]),
            cases[i][1].map((value) => [value, 'mutation']), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
    const custom = [
        { code: setup + 'value.Total++; return value;', additionalCode: 'struct Box { public int Total { get => 0; set {} } }', detached: true },
        { code: setup + 'value.Total++; return value;', additionalCode: 'struct Box { public XmlDocument Child; public int Total { get => 0; set { Child.RemoveAll(); } } }' },
        { code: setup + 'value.Total++; return value;', additionalCode: 'struct Box { public Number Total { get; set; } } class Number { public static Number operator ++(Number value) => value; }' },
        { code: 'var values = (Box[])_context.Variables["A"].Value; values[0].Total++; return null;', additionalCode },
    ];
    for (const [i, result] of (await analyzeExpressions(custom)).entries()) {
        if (custom[i].detached) {
            // Executing an accessor on an unboxed, fieldless copy cannot mutate
            // the original variable through that receiver.
            assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']]);
            assert.deepEqual(result.diagnostics, []);
        } else assert.ok(result.references.some((ref) => ref.value === 'A' && ref.access === 'unknown'), custom[i].code);
        assert.ok(result.references.every((ref) => !['write', 'readwrite'].includes(ref.access)));
    }
});

test('struct member sources follow each local and copy at the time of use', async () => {
    const additionalCode = 'struct Box { public XmlDocument Child; public XmlDocument Sibling; public Inner Nested; public void Reset() { Child = new XmlDocument(); } public XmlDocument Replaced { set { Child = value; } } public XmlDocument Fresh { get { Child = new XmlDocument(); return Child; } } } struct Inner { public XmlDocument Child; } void Pass(Box value) {}';
    const setup = 'var value = (Box)_context.Variables["A"].Value; ';
    const cases = [
        ['value.Child = new XmlDocument(); Box? optional = value; var child = optional?.Child; child.InnerXml = "x";', []],
        ['value.Child = new XmlDocument(); Box? optional = value; var child = optional.Value.Child; child.InnerXml = "x";', []],
        ['var other = new Box(); other.Child = new XmlDocument(); var child = value.Child; child.InnerXml = "x";', ['A']],
        ['var copy = value; value.Child = new XmlDocument(); copy.Child.InnerXml = "x";', ['A']],
        ['value.Child = new XmlDocument(); var copy = value; copy.Child.InnerXml = "x";', []],
        ['var copy = value; copy.Child = new XmlDocument(); value.Child.InnerXml = "x";', ['A']],
        ['value.Child = new XmlDocument(); value.Sibling.InnerXml = "x";', ['A']],
        ['value.Nested.Child = new XmlDocument(); var copy = value; copy.Nested.Child.InnerXml = "x";', []],
        ['value.Child = (XmlDocument)_context.Variables["B"].Value; var child = value.Child; child.InnerXml = "x";', ['B']],
        ['value.Child = (XmlDocument)_context.Variables["B"].Value; Box? optional = value; var child = optional?.Child; child.InnerXml = "x";', ['B']],
        ['value.Child = (XmlDocument)_context.Variables["B"].Value; var other = new Box(); other.Child = new XmlDocument(); other.Child.InnerXml = "x";', []],
        ['var other = new Box(); other.Child = (XmlDocument)_context.Variables["B"].Value; Pass(other);', ['B'], 'argument'],
        ['var other = new Box(); other.Reset(); other.Child.InnerXml = "x";', []],
        ['value.Child = (XmlDocument)_context.Variables["B"].Value; Pass(value);', ['A', 'B'], 'argument'],
    ];
    for (const [i, result] of (await analyzeExpressions(cases.map(([tail]) => ({ code: setup + tail + ' return null;', additionalCode })))).entries()) {
        assert.deepEqual(result.references.filter((ref) => ref.access === 'unknown').map((ref) => [ref.value, ref.operation]),
            cases[i][1].map((value) => [value, cases[i][2] || 'mutation']), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
    const uncertain = [
        'if (DateTime.Now.Ticks > 0) value.Child = new XmlDocument(); value.Child.InnerXml = "x";',
        'for (var i = 0; i < 2; i++) { value.Child.InnerXml = "x"; value.Child = new XmlDocument(); }',
        'ref var slot = ref value.Child; slot = new XmlDocument(); value.Child.InnerXml = "x";',
        'value.Child = (XmlDocument)_context.Variables["B"].Value; value.Reset(); value.Child.InnerXml = "x";',
        'value.Child = (XmlDocument)_context.Variables["B"].Value; var fresh = value.Fresh; value.Child.InnerXml = "x";',
        'value.Child = new XmlDocument(); value.Replaced = (XmlDocument)_context.Variables["B"].Value; value.Child.InnerXml = "x";',
    ];
    for (const [i, result] of (await analyzeExpressions(uncertain.map((tail) => ({ code: setup + tail + ' return null;', additionalCode })))).entries()) {
        const offset = (setup + uncertain[i]).indexOf('value.Child.InnerXml');
        assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source' && issue.offset === offset), uncertain[i]);
        assert.ok(!result.references.some((ref) => ref.access === 'unknown' && ref.operation === 'mutation' && ref.offset === offset), uncertain[i]);
        if (uncertain[i].includes('value.Replaced')) assert.ok(result.references.some((ref) =>
            ref.value === 'A' && ref.access === 'unknown' && ref.operation === 'mutation' &&
            ref.offset === (setup + uncertain[i]).indexOf('value.Replaced')), 'The custom setter itself must remain visible.');
    }
});

test('scalar result chains agree with local aliases and retain invalid uses and actual setters', async () => {
    const setup = 'var xml = (XmlDocument)_context.Variables["A"].Value; ';
    const codes = [
        setup + 'return xml.InnerText.Trim();',
        setup + 'var text = xml.InnerText; return text.Trim();',
        setup + 'return xml?.InnerText.Trim();',
        setup + 'return xml?.DocumentElement.InnerText.Trim();',
        'var values = (string[])_context.Variables["A"].Value; return values.Length.ToString();',
        'var values = (string[])_context.Variables["A"].Value; return values?.Length.ToString();',
        'var values = (int[])_context.Variables["A"].Value; return values[0].ToString();',
        'var value = (int)_context.Variables["A"].Value; object copy = value; return copy.ToString();',
        'return ((int)_context.Variables["A"].Value).ToString();',
    ];
    for (const [i, result] of (await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })))).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], codes[i]);
        assert.deepEqual(result.diagnostics, [], codes[i]);
    }
    for (const code of [setup + 'xml.InnerText = "x"; return null;', setup + 'xml.InnerText += "x"; return null;']) {
        const [result] = await analyzeExpressions([{ code, additionalCode: '' }]);
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access, ref.operation]),
            [['A', 'read', undefined], ['A', 'unknown', 'mutation']]);
    }
    const [invalid] = await analyzeExpressions([{ code: setup + 'return xml.InnerText.Missing;', additionalCode: '' }]);
    assert.ok(invalid.references.some((ref) => ref.access === 'unknown' && ref.operation === 'unresolved'));
    const [getter] = await analyzeExpressions([{ code: 'var value = (Container)_context.Variables["A"].Value; return value?.Text.Trim();',
        additionalCode: 'class Container { public string Text => "x"; }' }]);
    assert.deepEqual(getter.references.map((ref) => [ref.value, ref.access, ref.operation]),
        [['A', 'read', undefined], ['A', 'unknown', 'call']]);
});

test('instance field aliases preserve mutations without duplicate references or borrowing static storage', async () => {
    const setup = 'var value = (Container)_context.Variables["A"].Value; ';
    const additionalCode = 'class Container { public XmlDocument Child; public Container Next; public int Count; public static XmlDocument StaticChild; }';
    const cases = [
        ['var child = value.Child; child.InnerXml = "x";', 'child.InnerXml'],
        ['value.Child.InnerXml = "x";', 'value.Child'],
        ['var child = value.Next.Child; child.InnerXml = "x";', 'child.InnerXml'],
        ['var child = value?.Child; child.InnerXml = "x";', 'child.InnerXml'],
        ['var child = value.Child; value = new Container(); child.InnerXml = "x";', 'child.InnerXml'],
    ];
    for (const [i, result] of (await analyzeExpressions(cases.map(([tail]) => ({ code: setup + tail + ' return null;', additionalCode })))).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access, ref.operation]),
            [['A', 'read', undefined], ['A', 'unknown', 'mutation']], cases[i][0]);
        assert.equal(result.references[1].offset, setup.length + cases[i][0].indexOf(cases[i][1]));
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
    for (const tail of [
        'var child = value.Child; child = new XmlDocument(); child.InnerXml = "x";',
        'var child = Container.StaticChild; child.InnerXml = "x";',
        'return value.Count.ToString();',
    ]) {
        const [result] = await analyzeExpressions([{ code: setup + tail + ' return null;', additionalCode }]);
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], tail);
        assert.deepEqual(result.diagnostics, [], tail);
    }
});

test('stored properties retain later uses in code and helpers without transferring tuple siblings', async () => {
    const cases = [
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; this.Stored.InnerXml = "x"; return null;',
            additionalCode: 'XmlDocument Stored { get; set; }', part: 'code', text: 'this.Stored' },
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; Mutate(); return null;',
            additionalCode: 'XmlDocument Stored { get; set; } void Mutate() { Stored.InnerXml = "x"; }', part: 'additionalCode', text: 'Stored.InnerXml' },
        { code: 'Stored = (XmlDocument)_context.Variables["A"].Value; var copy = Stored; copy.InnerXml = "x"; return null;',
            additionalCode: 'XmlDocument Stored { get; set; }', part: 'code', text: 'copy.InnerXml' },
    ];
    for (const [i, result] of (await analyzeExpressions(cases)).entries()) {
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']], cases[i].code);
        assert.deepEqual(result.diagnostics.map((issue) => [issue.code, issue.part, issue.offset]),
            [['unresolved-value-source', cases[i].part, cases[i][cases[i].part].indexOf(cases[i].text)]], cases[i].code);
    }
    const tuple = 'var box = new Box(); (box.Fresh, (box.Original, box.Other)) = (new XmlDocument(), ((XmlDocument)_context.Variables["A"].Value, new XmlDocument())); box.Fresh.InnerXml = "x"; box.Other.InnerXml = "x"; box.Original.InnerXml = "x"; return null;';
    for (const declarations of ['public XmlDocument Fresh, Original, Other;', 'public XmlDocument Fresh {get;set;} public XmlDocument Original {get;set;} public XmlDocument Other {get;set;}']) {
        const [result] = await analyzeExpressions([{ code: tuple, additionalCode: `class Box { ${declarations} }` }]);
        assert.deepEqual(result.references.map((ref) => [ref.value, ref.access]), [['A', 'read']]);
        assert.deepEqual(result.diagnostics.map((issue) => [issue.code, issue.offset]), [['unresolved-value-source', tuple.indexOf('box.Original.InnerXml')]]);
    }
});

test('value origins follow use order, including copying, reassignment, self assignment and later initialization', async () => {
    const setup = 'var a = (XmlDocument)_context.Variables["A"].Value; ';
    const cases = [
        ['a.InnerXml = "x"; a = new XmlDocument(); a.InnerXml = "y";', ['A']],
        ['var copy = a; a = new XmlDocument(); copy.InnerXml = "x"; a.InnerXml = "y";', ['A']],
        ['a = (XmlDocument)_context.Variables["B"].Value; a.InnerXml = "x";', ['B']],
        ['a = a; a.InnerXml = "x";', ['A']],
        ['XmlDocument copy; copy = a; copy.InnerXml = "x";', ['A']],
        ['var copy = a; a = (XmlDocument)_context.Variables["B"].Value; a.InnerXml = "x"; copy.InnerXml = "y";', ['B', 'A']],
        ['var copy = checked(a); copy.InnerXml = "x";', ['A']],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: setup + code + ' return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.deepEqual(effects.map((ref) => ref.value), cases[i][1], cases[i][0]);
        assert.ok(effects.every((ref) => ref.operation === 'mutation' && !ref.conditional), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('deconstruction and whole-value patterns retain exact sources without transferring tuple siblings', async () => {
    const cases = [
        ['var (a,b) = ((XmlDocument)_context.Variables["A"].Value, new XmlDocument()); a.InnerXml = "x"; b.InnerXml = "y";', ['A']],
        ['var (a,(b,c)) = ((XmlDocument)_context.Variables["A"].Value, ((XmlDocument)_context.Variables["B"].Value, 0)); b.InnerXml = "x"; a.InnerXml = "y";', ['B', 'A']],
        ['XmlDocument a, b; (a,b) = (new XmlDocument(), (XmlDocument)_context.Variables["B"].Value); a.InnerXml = "x"; b.InnerXml = "y";', ['B']],
        ['if (_context.Variables["A"].Value is XmlDocument a) a.InnerXml = "x";', ['A'], true],
        ['if (_context.Variables["A"].Value is XmlDocument a) { a = new XmlDocument(); a.InnerXml = "x"; }', []],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.deepEqual(effects.map((ref) => ref.value), cases[i][1], cases[i][0]);
        assert.ok(effects.every((ref) => ref.operation === 'mutation' && ref.conditional === cases[i][2]), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('ref inputs retain their source, while changed outputs and uncertain control flow stay unassociated', async () => {
    const setup = 'var a = (XmlDocument)_context.Variables["A"].Value; ';
    const cases = [
        'Mutate(ref a); a.InnerXml = "x";',
        'Replace(out a); a.InnerXml = "x";',
        'if (Choose) a = new XmlDocument(); a.InnerXml = "x";',
        'while (Choose) { a.InnerXml = "x"; a = new XmlDocument(); }',
        'Action reset = () => a = new XmlDocument(); reset(); a.InnerXml = "x";',
        'goto use; a = new XmlDocument(); use: a.InnerXml = "x";',
    ];
    const results = await analyzeExpressions(cases.map((code) => ({ code: setup + code + ' return null;',
        additionalCode: 'bool Choose => DateTime.Now.Ticks > 0; void Mutate(ref XmlDocument value) {} void Replace(out XmlDocument value) { value = new XmlDocument(); }',
    })));
    for (const [i, result] of results.entries()) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.equal(effects.length, i === 0 ? 1 : 0, cases[i]);
        if (i === 0) assert.equal(effects[0].operation, 'argument');
        assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source' && issue.offset === setup.length + cases[i].indexOf('a.InnerXml')), cases[i]);
        assert.ok(!result.references.some((ref) => ref.operation === 'mutation'), 'An uncertain source must not become a fabricated mutation reference.');
    }
});

test('unsupported value uses fail closed and unrelated locals do not generate trace issues', async () => {
    const expressions = [
        { code: 'var a = _context.Variables["A"].Value; var values = new object[] { a }; return values;', additionalCode: '' },
        { code: 'var a = (XmlDocument)_context.Variables["A"].Value; if (a is { DocumentElement: var child }) child.InnerText = "x"; return null;', additionalCode: '' },
        { code: 'var a = new XmlDocument(); if (DateTime.Now.Ticks > 0) a = new XmlDocument(); a.InnerXml = "x"; return null;', additionalCode: '' },
        { code: 'while (DateTime.Now.Ticks > 0) { var a = (XmlDocument)_context.Variables["A"].Value; a.InnerXml = "x"; a = new XmlDocument(); } return null;', additionalCode: '' },
    ];
    const results = await analyzeExpressions(expressions);
    assert.ok(results[0].references.some((ref) => ref.access === 'unknown' && ref.operation === 'unresolved-use'));
    assert.ok(results[1].diagnostics.some((issue) => issue.code === 'unresolved-value-source'));
    assert.deepEqual(results[2], { references: [], diagnostics: [] });
    assert.ok(results[3].references.some((ref) => ref.access === 'unknown' && ref.operation === 'mutation'));
    assert.deepEqual(results[3].diagnostics, []);
});

test('invalid projections stay unresolved without contaminating independent reads', async () => {
    const codes = [
        'return _context.XmlVariables["A"].ValueString.Missing;',
        'var xml = (XmlDocument)_context.Variables["A"].Value; return xml.Missing;',
        'var text = _context.XmlVariables["A"].ValueString; return text["invalid"];',
        'var valid = _context.XmlVariables["B"].ValueString.Length; return _context.XmlVariables["A"].ValueString.Missing;',
        'var bad = Missing(); return _context.XmlVariables["B"].ValueString.Length;',
        'return GetVariableValue("A").Missing;',
        'var text = GetVariableValue("A"); return text.Missing;',
        'return _context.XmlVariables["A"].ValueString?.Missing;',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        if (i !== 4) {
            const unknown = result.references.filter((reference) => reference.access === 'unknown');
            assert.equal(unknown.length, 1, codes[i]);
            assert.equal(unknown[0].value, 'A', codes[i]);
            assert.equal(unknown[0].operation, 'unresolved', codes[i]);
            assert.equal(unknown[0].offset, i === 1 ? codes[i].lastIndexOf('xml.Missing')
                : i === 2 || i === 6 ? codes[i].lastIndexOf('text')
                    : i === 5 ? codes[i].indexOf('GetVariableValue') : codes[i].lastIndexOf('_context'));
        }
        for (const reference of result.references.filter((ref) => ref.value === 'B')) assert.equal(reference.access, 'read');
        assert.deepEqual(result.diagnostics, [], 'Synthetic-host failures must not be reported as CLM validation errors.');
    }
    assert.deepEqual(results[4].references.map(({ value, access }) => [value, access]), [['B', 'read']]);
});

test('conditional alias effects retain source alternatives without selecting a branch or inventing writes', async () => {
    const setup = 'var a = (XmlDocument)_context.Variables["A"].Value; var b = (XmlDocument)_context.Variables["B"].Value; ';
    const cases = [
        ['var n = Choose ? a : b; n.InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
        ['var n = a ?? b; n.InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
        ['var n = Choose ? a : a; n.InnerXml = "private-source-value";', ['A'], 'mutation'],
        ['var n = Choose ? a : new XmlDocument(); n.InnerXml = "private-source-value";', ['A'], 'mutation'],
        ['var n = a ?? new XmlDocument(); n.InnerXml = "private-source-value";', ['A'], 'mutation'],
        ['var n = Choose ? (a ?? b) : null; var alias = n; alias.InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
        ['var n = Choose switch { true => a, false => b }; n.InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
        ['var n = a switch { var whole => whole }; n.InnerXml = "private-source-value";', ['A'], 'mutation'],
        ['var n = a switch { XmlDocument whole => whole, _ => null }; n.InnerXml = "private-source-value";', ['A'], 'mutation'],
        ['var n = Choose ? a : b; n?.AppendChild(null);', ['A', 'B'], 'call'],
        ['var n = Choose ? a : b; Pass(n);', ['A', 'B'], 'argument'],
        ['(Choose ? a : b).InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
        ['(a ?? b).InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
        ['(Choose switch { true => a, false => b }).InnerXml = "private-source-value";', ['A', 'B'], 'mutation'],
    ];
    const expressions = cases.map(([code]) => ({ code: `${setup}${code} return null;`, additionalCode: 'bool Choose => DateTime.Now.Ticks > 0; void Pass(object value) {}' }));
    const results = await analyzeExpressions(expressions);
    for (const [i, result] of results.entries()) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.deepEqual(effects.map((ref) => ref.value).sort(), cases[i][1], cases[i][0]);
        assert.ok(effects.every((ref) => ref.conditional === true && ref.operation === cases[i][2]), cases[i][0]);
        assert.deepEqual(result.references.filter((ref) => ref.access === 'read').map((ref) => ref.value), ['A', 'B']);
        assert.ok(effects.every((ref) => ref.offset >= setup.length));
        assert.ok(result.references.every((ref) => !['write', 'readwrite'].includes(ref.access)));
        assert.ok(!JSON.stringify(result).includes('private-source-value'));
        assert.deepEqual(result.diagnostics, []);
    }
});

test('branch conditions, reassigned aliases and method results are not mistaken for conditional value origins', async () => {
    const setup = 'var a = (XmlDocument)_context.Variables["A"].Value; ';
    const cases = [
        'var n = a == null ? new XmlDocument() : new XmlDocument(); n.InnerXml = "x";',
        'var n = a switch { _ => new XmlDocument() }; n.InnerXml = "x";',
        'var n = true ? a : null; n = new XmlDocument(); n.InnerXml = "x";',
        'var n = true ? a : null; Action reset = () => n = new XmlDocument(); reset(); n.InnerXml = "x";',
        'var n = a ?? new XmlDocument(); return n.DocumentElement;',
    ];
    const results = await analyzeExpressions(cases.map((code) => ({ code: `${setup}${code} return null;`, additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(result.references.map(({ value, access }) => [value, access]), [['A', 'read']], cases[i]);
    }
    const [copy] = await analyzeExpressions([{ code: `${setup}var n = true ? (XmlDocument)a.Clone() : new XmlDocument(); n.InnerXml = "x"; return null;`, additionalCode: '' }]);
    assert.deepEqual(copy.references.map(({ value, access, operation, conditional }) => [value, access, operation, conditional]),
        [['A', 'read', undefined, undefined], ['A', 'unknown', 'call', undefined]]);
});

test('user conversions in conditional expressions do not turn the converted result into a variable alias', async () => {
    const setup = 'var a = (XmlDocument)_context.Variables["A"].Value; ';
    const codes = [
        'Copy n = Choose ? a : new Copy(); n.Text = "x";',
        'Copy n = (Choose ? a : a); n.Text = "x";',
        'Copy n = (a ?? new XmlDocument()); n.Text = "x";',
        'Copy n = a; n.Text = "x";',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code: `${setup}${code} return null;`,
        additionalCode: 'bool Choose => DateTime.Now.Ticks > 0; class Copy { public string Text; public static implicit operator Copy(XmlDocument value) => new Copy(); }',
    })));
    for (const [i, result] of results.entries()) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.ok(effects.length > 0, codes[i]);
        assert.ok(effects.every((ref) => ref.operation === 'call' && ref.offset < setup.length + codes[i].indexOf('n.Text')), codes[i]);
        assert.equal(result.references.filter((ref) => ref.access === 'read').length, 1);
        assert.deepEqual(result.diagnostics, []);
    }
});

test('inline alternatives, repeated alias joins and helpers retain bounded, navigable unknown effects', async () => {
    const codes = [
        '(true ? (XmlDocument)_context.Variables["A"].Value : new XmlDocument()).InnerXml = "<Root/>"; return null;',
        'var n0 = (XmlDocument)_context.Variables["A"].Value; ' + Array.from({ length: 30 }, (_, i) => `var n${i + 1} = true ? n${i} : n${i};`).join(' ') + ' n30.InnerXml = "<Root/>"; return null;',
    ];
    const helper = 'object Mutate() {\nvar a = (XmlDocument)_context.Variables["A"].Value;\nvar n = a ?? new XmlDocument();\nn.InnerXml = "<Root/>"; return null;\n}';
    const results = await analyzeExpressions([...codes.map((code) => ({ code, additionalCode: '' })), { code: helper + '\nreturn Mutate();', additionalCode: '' }]);
    for (const result of results) {
        const effects = result.references.filter((ref) => ref.access === 'unknown');
        assert.equal(effects.length, 1);
        assert.equal(effects[0].value, 'A');
        assert.equal(effects[0].operation, 'mutation');
        assert.equal(effects[0].conditional, true);
        assert.deepEqual(result.diagnostics, []);
    }
    const effect = results[2].references.find((ref) => ref.access === 'unknown');
    assert.equal(effect.part, 'code');
    assert.equal(effect.offset, helper.indexOf('n.InnerXml'));
    assert.equal(effect.line, 4);
    assert.equal(effect.column, 1);
});

test('assignments, compound assignments and unary updates preserve syntax and source coordinates', async () => {
    const codes = [
        '_context.Variables["A"].Value = GetVariableValue("B"); return null;',
        '_context.Variables["A"].Value += 1; return null;',
        '++_context.Variables["A"].Value; return null;',
        '_context.Variables["A"].Value--; return null;',
        '_context.Variables["A"].Value ??= "default"; return null;',
        '_context.XmlVariables["A"].ValueString -= "invalid"; return null;',
        '_context.XmlVariables["A"].ValueString = Missing(); return null;',
    ];
    const expected = ['assignment', 'unresolved', 'unresolved', 'unresolved', 'compound-assignment', 'unresolved', 'unresolved'];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        const target = result.references.find((reference) => reference.value === 'A');
        assert.equal(target.access, 'unknown', codes[i]);
        assert.equal(target.operation, expected[i], codes[i]);
        assert.equal(codes[i].slice(target.offset, target.offset + 8), '_context');
    }
    assert.equal(results[0].references.find((reference) => reference.value === 'B').access, 'read');
});

test('retrieved value mutations remain visible through casts, projections and stable aliases', async () => {
    const cases = [
        ['var xml = (XmlDocument)_context.Variables["A"].Value; xml.DocumentElement.InnerText = "x"; return null;', 'mutation'],
        ['var xml = _context.Variables["A"].Value as XmlDocument; var root = xml.DocumentElement; root.InnerText = "x"; return null;', 'mutation'],
        ['((XmlDocument)_context.Variables["A"].Value).DocumentElement.InnerText = "x"; return null;', 'mutation'],
        ['_context.Variables["A"].Value.Total++; return null;', 'unresolved'],
        ['var value = _context.Variables["A"].Value; ++value.Total; return null;', 'unresolved'],
        ['var xml = (XmlDocument)_context.Variables["A"].Value; xml?.DocumentElement?.AppendChild(null); return null;', 'call'],
        ['var values = (object[])_context.Variables["A"].Value; values[0] = null; return null;', 'mutation'],
        ['var xml = (XmlDocument)_context.Variables["A"].Value; Pass((object)xml); return null;', 'argument'],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code, additionalCode: 'void Pass(object value) {}' })));
    for (const [i, result] of results.entries()) {
        assert.ok(result.references.some((reference) => reference.value === 'A' && reference.access === 'unknown' && reference.operation === cases[i][1]), cases[i][0]);
        assert.ok(result.references.every((reference) => reference.access !== 'write' && reference.access !== 'readwrite'));
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('ordinary value reads and unrelated objects do not acquire fabricated mutation effects', async () => {
    const cases = [
        'var xml = (XmlDocument)_context.Variables["A"].Value; return xml.DocumentElement.InnerText;',
        'var xml = (XmlDocument)_context.Variables["A"].Value; xml = new XmlDocument(); xml.InnerXml = "<Root/>"; return null;',
        'var xml = (XmlDocument)_context.Variables["A"].Value; var copy = (XmlDocument)xml.Clone(); copy.InnerXml = "<Root/>"; return null;',
        'var xml = (XmlDocument)_context.Variables["A"].Value; var copy = (Copy)xml; copy.Text = "x"; return null;',
    ];
    const results = await analyzeExpressions(cases.map((code) => ({ code, additionalCode: 'class Copy { public string Text; public static explicit operator Copy(XmlDocument value) => new Copy(); }' })));
    for (const result of results.slice(0, 2)) assert.deepEqual(result.references.map(({ value, access }) => [value, access]), [['A', 'read']]);
    for (const result of results.slice(2)) {
        assert.deepEqual(result.references.map(({ value, access }) => [value, access]), [['A', 'read'], ['A', 'unknown']]);
        assert.equal(result.references[1].operation, 'call', 'The call is unresolved; the returned object is not an alias.');
    }
});

test('local compiler analysis never executes code and handles non-value uses without invented reads', async () => {
    const marker = `/tmp/dsdebug-trace-must-not-execute-${process.pid}`;
    assert.equal(fs.existsSync(marker), false);
    const codes = [
        `System.IO.File.WriteAllText("${marker}", "executed"); return GetVariableValue("A");`,
        'return nameof(_context.Variables);',
        '_context.Variables = null; return _context.Variables["A"].Value;',
        '_context = null; return _context.Variables["A"].Value;',
        'var handle = _context.Variables["A"]; Pass(handle);',
        '_context.Variables["A"] = null;',
        '(_context.Variables["A"].Value, _context.Variables["B"].Value) = (1, 2);',
        'var values = _context.Variables; object other; (values, other) = (null, null); values["A"].Value = 1;',
        'object other; (_context, other) = (null, null); return _context.Variables["A"].Value;',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    assert.equal(fs.existsSync(marker), false);
    assert.deepEqual(results[0].references.map((r) => [r.value, r.access]), [['A', 'read']]);
    assert.deepEqual(results[1], { references: [], diagnostics: [] });
    for (const result of results.slice(2, 4)) {
        assert.deepEqual(result.references, []);
        assert.ok(result.diagnostics.some((d) => d.code === 'unresolved-host-use'));
    }
    for (const result of results.slice(4, 6)) assert.ok(result.references.every((r) => r.access === 'unknown'));
    assert.deepEqual(results[6].references.map((r) => [r.value, r.access, r.operation]), [['A', 'unknown', 'assignment'], ['B', 'unknown', 'assignment']]);
    assert.deepEqual(results[7].references, []);
    assert.ok(results[7].diagnostics.length > 0);
    assert.deepEqual(results[8].references, []);
    assert.ok(results[8].diagnostics.length > 0);
});

test('invalid analysis batches are rejected and missing compiler results never use heuristic directions', async () => {
    for (const requests of [null, [{}]]) await assert.rejects(analyzeExpressions(requests), { code: 'TRACE_INVALID' });
    await assert.rejects(analyzeExpressions([{ code: 'a'.repeat(100_001), additionalCode: '' }]), { code: 'TRACE_LIMIT' });
    const index = buildVariableTraceIndex({ cells: [{ id: 'step', type: 'springcm.Step', activityName: 'LogActivity',
        message: { type: 'Expression', value: { code: 'return GetVariableValue("A");' } },
    }] });
    assert.deepEqual(index.references, []);
    assert.equal(index.diagnostics[0].code, 'expression-not-analyzed');
});

test('ref aliases, reassigned delegate receivers and invalid calls do not establish variable access', async () => {
    const codes = [
        'var values = _context.Variables; ref var alias = ref values; alias = null; return values["A"].Value;',
        'ref var slot = ref _context.Variables; slot = null; return _context.Variables["A"].Value;',
        'var item = _context.Variables["A"]; ref var alias = ref item; alias = _context.Variables["B"]; return item.Value;',
        'var c = _context; c = null; Func<string, string> read = c.GetVariableValue; return read("A");',
        'return GetVariableValue("A", "B");',
        'var c = _context; Func<string, string> read = c.GetVariableValue; return read("A");',
        'var values = _context.Variables; var item = values["A"]; item.Value = "new"; return item.Value;',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (const result of results.slice(0, 5)) {
        assert.ok(result.references.every((r) => r.access === 'unknown'), JSON.stringify(result));
        assert.ok(result.diagnostics.length || result.references.length, 'Unresolved host access must remain visible.');
    }
    assert.deepEqual(results[5].references.map((r) => [r.value, r.access]), [['A', 'read']]);
    assert.ok(results[6].references.some((r) => r.value === 'A' && r.access === 'unknown' && r.operation === 'assignment'));
    assert.ok(results[6].references.some((r) => r.value === 'A' && r.access === 'read'));
});

test('mutating or passing a retrieved Value alias retains an unknown effect without inventing a write', async () => {
    const codes = [
        'var value = _context.Variables["A"].Value; value.InnerText = "new"; return null;',
        'var value = _context.Variables["A"].Value; var alias = value; alias.AppendChild(null); return null;',
        'var value = _context.Variables["A"].Value; Pass(value); return null;',
        'var value = _context.Variables["A"].Value; return value;',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (const result of results.slice(0, 3)) {
        assert.deepEqual(result.references.map((r) => [r.value, r.access]), [['A', 'read'], ['A', 'unknown']]);
    }
    assert.deepEqual(results[3].references.map((r) => [r.value, r.access]), [['A', 'read']]);
});

test('delegate aliases, constructors, explicit Invoke and conditional calls retain the getter and call location', async () => {
    const expressions = [
        'Func<string,string> f = _context.GetVariableValue; var g = f; return g("A");',
        'Func<string,string> f = _context.GetVariableValue; var g = f; var h = g; return h.Invoke("A");',
        'Func<string,string> f = _context.GetVariableValue; return f.Invoke("A");',
        'Func<string,string> f = _context.GetVariableValue; return f?.Invoke("A");',
        'Func<string,string> f = _context.GetVariableValue; var g = new Func<string,string>(f); return g("A");',
        'Func<string,string> f = _context.GetVariableValue; var g = (Func<string,string>)f; return g("A");',
        'Func<string,string> f = _context.GetVariableValue; return f(arg: "A");',
        'return _context?.GetVariableValue("A");',
    ].map((code) => ({ code, additionalCode: '' }));
    const results = await analyzeExpressions(expressions);
    for (let i = 0; i < results.length; i++) {
        const result = results[i];
        assert.deepEqual(result.references.map((r) => [r.value, r.access]), [['A', 'read']], expressions[i].code);
        assert.deepEqual(result.diagnostics, [], expressions[i].code);
        assert.ok(result.references[0].offset > expressions[i].code.lastIndexOf('return '));
    }
});

test('unresolved delegate uses remain visible without attributing calls to a replaced or incompatible getter', async () => {
    const codes = [
        'Func<string,string> f = _context.GetVariableValue; var g = f; f = null; return g("A");',
        'Func<string,string> f = _context.GetVariableValue; var g = f; g = Other; return g.Invoke("A");',
        'Func<string,string> f = _context.GetVariableValue; Pass(ref f); return f("A");',
        'Func<object,object> f = _context.GetVariableValue; return f("A");',
        'Func<string,string> f = _context.GetVariableValue; return f;',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: 'string Other(string value) => value;' })));
    for (let i = 0; i < results.length; i++) {
        assert.deepEqual(results[i].references, [], codes[i]);
        assert.ok(results[i].diagnostics.some((d) => d.code === 'unresolved-host-use' || d.code === 'unresolved-host-call'), codes[i]);
    }
});

test('invalid lookup calls never substitute a method candidate for a bound call', async () => {
    const codes = [
        'return GetVariableValue(wrongName: "A");',
        'return _context.GetVariableValue(wrongName: "A");',
        'return GetVariableValue(name: "A");', // The CLM host parameter name is not verified.
        'return GetVariableValue("A", "B");',
        'return GetVariableValue(123);',
        'return GetVariableValue(missingName);',
        'Func<string,string> f = _context.GetVariableValue; return f(wrongName: "A");',
        'Func<string,string> f = _context.GetVariableValue; return f.Invoke(wrongName: "A");',
        'Func<string,string> f = _context.GetVariableValue; return f(123);',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (let i = 0; i < results.length; i++) {
        assert.deepEqual(results[i].references, [], codes[i]);
        assert.deepEqual(results[i].diagnostics.map((d) => d.code), ['unresolved-host-call'], codes[i]);
    }
    const [valid] = await analyzeExpressions([{ code: 'var name = DateTime.Now.ToString(); return GetVariableValue(name);', additionalCode: '' }]);
    assert.deepEqual(valid.references, []);
    assert.deepEqual(valid.diagnostics.map(({ code, access }) => [code, access]), [['dynamic-variable', 'read']]);
});

test('unused context delegates stay quiet while conflicting CLM lookup declarations remain unresolved', async () => {
    const codes = [
        'Func<string,string> f = _context.GetVariableValue; return null;',
        'Func<string,string> f = _context.GetVariableValue; var g = new Func<string,string>(f); return nameof(g);',
        'string GetVariableValue(string name) => name; Func<string,string> f = GetVariableValue; var g = f; return g.Invoke("A");',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (const result of results.slice(0, 2)) assert.deepEqual(result, { references: [], diagnostics: [] });
    assert.deepEqual(results[2].references, []);
    assert.deepEqual(results[2].diagnostics.map((issue) => issue.code), ['unresolved-host-scope']);
});

test('unresolved indexers retain their location without inventing a target or access, including through aliases', async () => {
    const codes = [
        'return _context.Variables["A", "B"].Value;',
        'return _context.Variables[wrongName: "A"].Value;',
        '_context.XmlVariables[wrongName: "A"].ValueString = "x"; return null;',
        'return _context.Variables[name: "A"].Value;', // The CLM indexer parameter name is not verified.
        'return _context.Variables[123].Value;',
        'return _context.Variables[missingName].Value;',
        'var values = _context.Variables; var item = values["A", "B"]; var alias = item; alias.Value += 1; return alias.Value;',
        'var value = _context.Variables[wrongName: "A"].Value; value.InnerText = "x"; return null;',
        'var handle = _context.Variables["A", "B"]; return handle;',
    ];
    const results = await analyzeExpressions(codes.map((code) => ({ code, additionalCode: '' })));
    for (let i = 0; i < results.length; i++) {
        assert.deepEqual(results[i].references, [], codes[i]);
        assert.deepEqual(results[i].diagnostics.map((d) => d.code), ['unresolved-host-indexer'], codes[i]);
        const issue = results[i].diagnostics[0];
        assert.equal(issue.access, undefined, codes[i]);
        assert.equal(issue.part, 'code');
        assert.ok(codes[i].slice(issue.offset).startsWith(i === 6 ? 'values[' : '_context.'), codes[i]);
    }
    const [helper, nested, valid] = await analyzeExpressions([
        { code: 'return Helper();', additionalCode: 'string Helper() => _context.XmlVariables["A", "B"].ValueString;' },
        { code: 'return _context.Variables[wrongName: GetVariableValue("B")].Value;', additionalCode: '' },
        { code: 'const string key = "A"; var values = _context.Variables; var item = values[key]; item.Value = "x"; string name = DateTime.Now.ToString(); return _context.XmlVariables[name].ValueString;', additionalCode: '' },
    ]);
    assert.deepEqual(helper.references, []);
    assert.deepEqual(helper.diagnostics.map(({ code, part }) => [code, part]), [['unresolved-host-scope', 'additionalCode']]);
    assert.deepEqual(nested.references.map(({ value, access }) => [value, access]), [['B', 'read']]);
    assert.deepEqual(nested.diagnostics.map((d) => d.code), ['unresolved-host-indexer']);
    assert.deepEqual(valid.references.map(({ value, access, operation }) => [value, access, operation]), [['A', 'unknown', 'assignment']]);
    assert.deepEqual(valid.diagnostics.map(({ code, access }) => [code, access]), [['dynamic-variable', 'read']]);
});
