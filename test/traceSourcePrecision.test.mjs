import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeExpressions } from '../src/server/traceExpressions.js';

const effects = (result) => result.references.filter((ref) => ref.access === 'unknown');

test('bare CLM lookup shorthand cannot bypass a replaced context', async () => {
    const code = '_context = null; return GetVariableValue("A");';
    const [result] = await analyzeExpressions([{ code, additionalCode: '' }]);
    assert.deepEqual(result.references, []);
    assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-host-use' && issue.offset === code.indexOf('GetVariableValue')));
});

test('copied struct arguments retain only their remaining shared members', async () => {
    const additionalCode = 'struct Box { public XmlDocument Child; public Inner Nested; public XmlDocument Property { get; set; } } struct Inner { public XmlDocument Child; } void Inspect(object value) {}';
    const setup = 'var value = (Box)_context.Variables["A"].Value; ';
    const reset = 'value.Child = new XmlDocument(); value.Nested.Child = new XmlDocument(); value.Property = new XmlDocument(); ';
    const cases = [
        ['value.Child = new XmlDocument(); Inspect(value);', ['A']],
        [reset + 'Inspect(value);', []],
        [reset + 'object boxed = value; Inspect(boxed);', []],
        [reset + 'Box? optional = value; Inspect(optional);', []],
        ['var copy = value; ' + reset + 'Inspect(copy);', ['A']],
        [reset + 'value.Property = (XmlDocument)_context.Variables["B"].Value; Inspect(value);', ['B']],
        ['value.Child = (XmlDocument)_context.Variables["B"].Value; Inspect(value.Nested.Child);', ['A']],
    ];
    const results = await analyzeExpressions(cases.map(([tail]) => ({ code: setup + tail + ' return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation]), cases[i][1].map((value) => [value, 'argument']), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('initializer snapshots track nested struct fields and stop at executable setters and reference containers', async () => {
    const cases = [
        { code: 'var value = new Box { Nested = new Inner { Child = _context.XmlVariables["A"].Value } }; value.Nested.Child.InnerText = "x"; return null;', additionalCode: 'struct Box { public Inner Nested; } struct Inner { public XmlElement Child; }', effect: 'mutation' },
        { code: 'var value = new Box { Child = _context.XmlVariables["A"].Value }; value.Child = new XmlDocument().DocumentElement; value.Child.InnerText = "x"; return null;', additionalCode: 'struct Box { public XmlElement Child { get; set; } }' },
        { code: 'var value = new Box { Child = _context.XmlVariables["A"].Value, Reset = 1 }; value.Child.InnerText = "x"; return null;', additionalCode: 'struct Box { public XmlElement Child; public int Reset { set { Child = null; } } }', diagnostic: true },
        { code: 'var value = new Box { Child = _context.XmlVariables["A"].Value }; value.Child = null; value.Child.InnerText = "x"; return null;', additionalCode: 'class Box { public XmlElement Child; }' },
    ];
    for (const [i, result] of (await analyzeExpressions(cases)).entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation]), cases[i].effect ? [['A', cases[i].effect]] : [], cases[i].code);
        assert.equal(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source'), !!cases[i].diagnostic, cases[i].code);
    }
});

test('local helper returns distinguish direct sources, alternatives, closures and fresh results', async () => {
    const cases = [
        ['XmlElement Read() { return _context.XmlVariables["A"].Value; } var value = Read(); value.InnerText = "x";', ['A']],
        ['XmlElement Read() => _context.XmlVariables["A"].Value; Read().InnerText = "x";', ['A']],
        ['XmlElement Read() => DateTime.Now.Ticks > 0 ? _context.XmlVariables["A"].Value : _context.XmlVariables["B"].Value; var value = Read(); value.InnerText = "x";', ['A', 'B'], false, true],
        ['XmlElement Read() { var source = _context.XmlVariables["A"].Value; return source; } var value = Read(); value.InnerText = "x";', [], true],
        ['var source = _context.XmlVariables["A"].Value; XmlElement Read() => source; source = null; var value = Read(); value.InnerText = "x";', [], true],
        ['XmlElement Read() => new XmlDocument().DocumentElement; var value = Read(); value.InnerText = "x";', []],
        ['XmlElement Read() => Read(); var value = Read(); value.InnerText = "x";', []],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation, !!ref.conditional]), cases[i][1].map((value) => [value, 'mutation', !!cases[i][3]]), cases[i][0]);
        assert.equal(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source'), !!cases[i][2], cases[i][0]);
    }
});

test('XML getter overrides survive base casts, conditional aliases and helper returns without affecting ordinary DOM projections', async () => {
    const additionalCode = 'class FreshXml : XmlDocument { public override XmlNode FirstChild => new XmlDocument(); }';
    const cases = [
        ['XmlNode value = (FreshXml)_context.Variables["A"].Value; var copy = value; var child = copy.FirstChild; child.InnerXml = "x";', 'call'],
        ['XmlNode value = DateTime.Now.Ticks > 0 ? (FreshXml)_context.Variables["A"].Value : new XmlDocument(); var child = value?.FirstChild; child.InnerXml = "x";', 'call'],
        ['XmlNode Read() => (FreshXml)_context.Variables["A"].Value; var value = Read(); var child = value.FirstChild; child.InnerXml = "x";', 'call'],
        ['var value = (XmlDocument)_context.Variables["A"].Value; var child = value.FirstChild; child.InnerXml = "x";', 'mutation'],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation]), [['A', cases[i][1]]], cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('stable callable results retain exact sources through aliases and invocation wrappers', async () => {
    const source = '_context.XmlVariables["A"].Value';
    const cases = [
        [`Func<XmlElement> read = () => ${source}; var value = read();`, ['A']],
        [`Func<XmlElement> read = () => { return ${source}; }; var value = read.Invoke();`, ['A']],
        [`Func<XmlElement> read = delegate { return ${source}; }; var copy = read; var value = copy();`, ['A']],
        [`XmlElement Read() => ${source}; Func<XmlElement> read = Read; var value = read();`, ['A']],
        [`var read = new Func<XmlElement>(() => ${source}); var value = read!();`, ['A']],
        [`object read = (Func<XmlElement>)(() => ${source}); var value = ((Func<XmlElement>)read)();`, ['A']],
        [`object read = (Func<XmlElement>)(() => ${source}); var value = (read as Func<XmlElement>)();`, ['A']],
        [`Func<XmlElement> read; var value = (read = () => ${source})();`, ['A']],
        [`Func<XmlElement> read = () => ${source}; var value = read?.Invoke();`, ['A'], true],
        [`var value = (DateTime.Now.Ticks > 0 ? (Func<XmlElement>)(() => ${source}) : () => _context.XmlVariables["B"].Value)();`, ['A', 'B'], true],
        [`Func<XmlElement> read = () => ${source}; var value = (read ?? (() => new XmlDocument().DocumentElement))();`, ['A'], true],
        [`var read = DateTime.Now.Ticks switch { 0 => (Func<XmlElement>)(() => ${source}), _ => () => new XmlDocument().DocumentElement }; var value = read();`, ['A'], true],
        ['Func<XmlElement> read = () => new XmlDocument().DocumentElement; var value = read();', []],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation, !!ref.conditional]), cases[i][1].map((value) => [value, 'mutation', !!cases[i][2]]), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('changed or unresolved callable results keep source locations without guessing a variable', async () => {
    const source = '_context.XmlVariables["A"].Value';
    const cases = [
        { code: `Func<XmlElement> read = () => ${source}; read = () => new XmlDocument().DocumentElement; var value = read();`, detached: true },
        { code: `Func<XmlElement> read = () => ${source}; var copy = read; read = null; var value = copy();` },
        { code: `var source = ${source}; Func<XmlElement> read = () => source; source = null; var value = read();` },
        { code: `Func<XmlElement> read = () => { var source = ${source}; return source; }; var value = read();` },
        { code: `Func<int,XmlElement> read = ignored => ${source}; var value = read(0);` },
        { code: `Func<XmlElement> read = () => ${source}; Replace(ref read); var value = read();`, additionalCode: 'void Replace(ref Func<XmlElement> read) { read = null; }', detached: true },
        { code: `Read = () => ${source}; var value = Read();`, additionalCode: 'Func<XmlElement> Read;' },
        { code: `Read = () => ${source}; var value = Read();`, additionalCode: 'Func<XmlElement> Read { get; set; }' },
        { code: `Func<XmlElement> Make() => () => ${source}; var read = Make(); var value = read();` },
        { code: `Func<XmlElement> read = null; read = () => DateTime.Now.Ticks > 0 ? ${source} : read(); var value = read();` },
    ];
    const results = await analyzeExpressions(cases.map(({ code, additionalCode = '' }) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i].code);
        if (cases[i].detached) assert.deepEqual(result.diagnostics, [], cases[i].code);
        else assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source' && issue.part === 'code' && issue.offset === cases[i].code.length + 1), cases[i].code);
    }
    const [unrelated] = await analyzeExpressions([{ code: 'Func<XmlElement> read = null; read = () => read(); var value = read(); value.InnerText = "x"; return null;', additionalCode: '' }]);
    assert.deepEqual(unrelated.references, []);
    assert.deepEqual(unrelated.diagnostics, []);
});

test('XML scalar getter overrides retain call effects after widening while ordinary getters remain reads', async () => {
    const additionalCode = 'class ChangingXml : XmlDocument { public override string InnerText { get { RemoveAll(); return "x"; } set { base.InnerText = value; } } }';
    const cases = [
        ['XmlNode value = (ChangingXml)_context.Variables["A"].Value; var copy = value; return copy.InnerText;', 'call'],
        ['XmlNode value = DateTime.Now.Ticks > 0 ? (ChangingXml)_context.Variables["A"].Value : new XmlDocument(); return value?.InnerText;', 'call', true],
        ['XmlNode Read() => (ChangingXml)_context.Variables["A"].Value; var value = Read(); return value.InnerText;', 'call'],
        ['Func<XmlNode> read = () => (ChangingXml)_context.Variables["A"].Value; var value = read(); return value.InnerText;', 'call'],
        ['var value = (XmlDocument)_context.Variables["A"].Value; return value.InnerText;'],
        ['XmlNode value = (ChangingXml)_context.Variables["A"].Value; value.InnerText = "x"; return null;', 'mutation'],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code, additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation, !!ref.conditional]), cases[i][1] ? [['A', cases[i][1], !!cases[i][2]]] : [], cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('struct instance calls retain only references still present in that copy', async () => {
    const additionalCode = 'struct Box { public XmlDocument Child; public Inner Nested; public XmlDocument Property { get; set; } public void Inspect() {} } struct Inner { public XmlDocument Child; }';
    const setup = 'var value = (Box)_context.Variables["A"].Value; ';
    const reset = 'value.Child = new XmlDocument(); value.Nested.Child = new XmlDocument(); value.Property = new XmlDocument(); ';
    const cases = [
        ['value.Child = new XmlDocument(); value.Inspect();', ['A']],
        [reset + 'value.Inspect();', []],
        [reset + 'object boxed = value; boxed.ToString();', []],
        [reset + 'Box? optional = value; optional?.Inspect();', []],
        ['var copy = value; ' + reset + 'copy.Inspect();', ['A']],
        [reset + 'value.Property = (XmlDocument)_context.Variables["B"].Value; value.Inspect();', ['B']],
        ['value.Child = (XmlDocument)_context.Variables["B"].Value; value.Nested.Child.RemoveAll();', ['A']],
    ];
    const results = await analyzeExpressions(cases.map(([tail]) => ({ code: setup + tail + ' return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation]), cases[i][1].map((value) => [value, 'call']), cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('combined delegates retain an unresolved result instead of guessing which callable returned it', async () => {
    const setup = 'Func<XmlElement> a = () => _context.XmlVariables["A"].Value; Func<XmlElement> b = () => new XmlDocument().DocumentElement; ';
    const tails = [
        'var value = (a + b)();',
        'var value = (b + a)();',
        'var combined = a + b; var value = combined();',
        'var combined = a + b; var value = (combined - b)();',
        'a += b; var value = a();',
        'a -= b; var value = a();',
        'Func<XmlElement> other = null; var value = (a + other)();',
    ];
    const results = await analyzeExpressions(tails.map((tail) => ({ code: setup + tail + ' value.InnerText = "x"; return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], tails[i]);
        assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source' && issue.offset === setup.length + tails[i].length + 1), tails[i]);
    }
    const [unrelated] = await analyzeExpressions([{ code: 'Func<XmlElement> a = () => new XmlDocument().DocumentElement; Func<XmlElement> b = () => null; var value = (a + b)(); value.InnerText = "x"; return null;', additionalCode: '' }]);
    assert.deepEqual(unrelated, { references: [], diagnostics: [] });
});

test('delegate containers keep unresolved use locations across element writes and shared aliases', async () => {
    const source = '() => _context.XmlVariables["A"].Value';
    const cases = [
        `Func<XmlElement>[] readers = { ${source} }; var value = readers[0]();`,
        `var readers = new Func<XmlElement>[] { ${source} }; var value = readers[0].Invoke();`,
        `var readers = new[] { (Func<XmlElement>)(${source}) }; var value = readers[0]?.Invoke();`,
        `var readers = new Func<XmlElement>[1]; readers[0] = ${source}; var value = readers[0]();`,
        `var readers = new Func<XmlElement>[1]; var copy = readers; copy[0] = ${source}; var value = readers[0]();`,
        `var readers = new Func<XmlElement>[1]; Func<XmlElement>[] copy; copy = readers; copy[0] = ${source}; var value = readers[0]();`,
        `var readers = new Func<XmlElement>[1]; object copy = readers; ((Func<XmlElement>[])copy)[0] = ${source}; var value = readers[0]();`,
        `Func<XmlElement>[] readers = { ${source} }; var copy = readers; var value = copy[0]();`,
        `Func<XmlElement>[,] readers = { { ${source} } }; var value = readers[0,0]();`,
        `var readers = new List<Func<XmlElement>> { ${source} }; var value = readers[0]();`,
    ];
    const results = await analyzeExpressions(cases.map((code) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i]);
        assert.ok(result.diagnostics.some((issue) => issue.code === 'unresolved-value-source' && issue.offset === cases[i].length + 1), cases[i]);
    }
    const [unrelated] = await analyzeExpressions([{ code: 'var unrelated = _context.XmlVariables["A"].Value; Func<XmlElement>[] readers = { () => new XmlDocument().DocumentElement }; var value = readers[0](); value.InnerText = "x"; return null;', additionalCode: '' }]);
    assert.deepEqual(effects(unrelated), []);
    assert.deepEqual(unrelated.diagnostics, []);
});

test('scalar-only struct copies detach across casts, returns and boxing while shared references survive', async () => {
    const additionalCode = 'struct Count { public int Number; public string Text { get; set; } public Inner Nested; public void Inspect() { Number++; } } struct Inner { public decimal Number; } struct Shared { public XmlElement Child; public void Inspect() {} } void Inspect(object value) {}';
    const cases = [
        ['((Count)_context.Variables["A"].Value).Inspect();'],
        ['object value = (Count)_context.Variables["A"].Value; value.ToString();'],
        ['Count Read() => (Count)_context.Variables["A"].Value; Read().Inspect();'],
        ['Func<Count> read = () => (Count)_context.Variables["A"].Value; read().Inspect();'],
        ['Inspect((Count)_context.Variables["A"].Value);'],
        ['object value = (Count?)_context.Variables["A"].Value; Inspect(value);'],
        ['Count? Read() => (Count?)_context.Variables["A"].Value; Read()?.Inspect();'],
        ['Inspect((Shared)_context.Variables["A"].Value);', 'argument'],
        ['Shared Read() => (Shared)_context.Variables["A"].Value; Read().Inspect();', 'call'],
        ['object value = (Shared)_context.Variables["A"].Value; Inspect(value);', 'argument'],
        ['Shared Read() => new Shared { Child = _context.XmlVariables["A"].Value }; Read().Child.InnerText = "x";', 'mutation'],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map((ref) => [ref.value, ref.operation]), cases[i][1] ? [['A', cases[i][1]]] : [], cases[i][0]);
        assert.deepEqual(result.diagnostics, [], cases[i][0]);
    }
});

test('delegate container sources follow the storage in use and actual population operations', async () => {
    const source = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const cases = [
        { code: `var readers = new System.Collections.Generic.List<Func<XmlElement>>(); readers.Add(${source});`, note: true },
        { code: `var readers = new System.Collections.Generic.List<Func<XmlElement>>(); var copy = readers; copy.Insert(0, ${source});`, note: true },
        { code: `var readers = new Func<XmlElement>[1]; Assign(readers, ${source});`, additionalCode: 'void Assign(Func<XmlElement>[] values, Func<XmlElement> reader) { values[0] = reader; }', note: true },
        { code: `var readers = new Func<XmlElement>[] { ${fresh} }; Assign(readers, ${source});`, additionalCode: 'void Assign(Func<XmlElement>[] values, Func<XmlElement> reader) { values = new Func<XmlElement>[1]; values[0] = reader; }' },
        { code: `var readers = new Func<XmlElement>[] { ${fresh} }; Assign(readers, ${source});`, additionalCode: 'void Assign(Func<XmlElement>[] values, Func<XmlElement> reader) { reader = () => new XmlDocument().CreateElement("Fresh"); values[0] = reader; }' },
        { code: `var readers = new Func<XmlElement>[] { ${fresh} }; Ignore(readers, ${source});`, additionalCode: 'void Ignore(Func<XmlElement>[] values, Func<XmlElement> reader) {}' },
        { code: `Func<XmlElement>[] Readers() => new Func<XmlElement>[] { ${source} }; var readers = Readers();`, note: true },
        { code: `Func<XmlElement>[] Readers() { return new Func<XmlElement>[] { ${source} }; } var readers = Readers();`, note: true },
        { code: `Func<XmlElement>[] readers = { ${fresh} }; var copy = readers; copy = new Func<XmlElement>[] { ${source} };` },
        { code: `Func<XmlElement>[] readers = { ${fresh} }; var copy = readers; copy = new Func<XmlElement>[1]; copy[0] = ${source};` },
        { code: `Func<XmlElement>[] readers = { ${source} }; readers = new Func<XmlElement>[] { ${fresh} };` },
        { code: `Func<XmlElement>[] readers = { ${source} }; var copy = readers; readers = new Func<XmlElement>[] { ${fresh} };`, target: 'copy', note: true },
        { code: `var readers = new Func<XmlElement>[1]; var copy = readers; copy[0] = ${source}; copy = new Func<XmlElement>[1];`, note: true },
        { code: `var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${fresh} }; var copy = readers; copy = new System.Collections.Generic.List<Func<XmlElement>>(); copy.Add(${source});` },
        { code: `var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${fresh} }; readers.Contains(${source});` },
        { code: `var readers = new Func<XmlElement>[] { ${fresh} };`, after: `readers[0] = ${source};` },
        { code: `var readers = new Func<XmlElement>[] { ${fresh} }; if (DateTime.Now.Ticks > 0) readers = new Func<XmlElement>[] { ${source} };`, note: true },
    ];
    const inputs = cases.map(({ code, additionalCode = '', target = 'readers', after = '' }) => ({
        code: `${code} var value = ${target}[0](); value.InnerText = "x"; ${after} return null;`, additionalCode,
    }));
    const results = await analyzeExpressions(inputs);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], inputs[i].code);
        assert.deepEqual(result.diagnostics.map(({ code, offset }) => [code, offset]),
            cases[i].note ? [['unresolved-value-source', inputs[i].code.indexOf('value.InnerText')]] : [], inputs[i].code);
    }
});

test('XML selection results retain mutation locations without attributing clones or custom returns to a variable', async () => {
    const cases = [
        ['var root = _context.XmlVariables["A"].Value; var value = root.SelectSingleNode("."); value.InnerText = "x";', 'value.InnerText'],
        ['var root = _context.XmlVariables["A"].Value; root.SelectSingleNode(".").InnerText = "x";', 'root.SelectSingleNode'],
        ['var root = _context.XmlVariables["A"].Value; var value = root.SelectNodes(".")[0]; value.InnerText = "x";', 'value.InnerText'],
        ['var root = _context.XmlVariables["A"].Value; var value = root?.SelectSingleNode("."); value.InnerText = "x";', 'value.InnerText'],
        ['var root = _context.XmlVariables["A"].Value; var value = root.CloneNode(true); value.InnerText = "x";'],
        ['var root = _context.XmlVariables["A"].Value; var value = root.CloneNode(true).SelectSingleNode("."); value.InnerText = "x";'],
        ['var root = _context.XmlVariables["A"].Value; var value = root.SelectSingleNode("."); value = new XmlDocument(); value.InnerText = "x";'],
        ['var root = new XmlDocument(); var value = root.SelectSingleNode("."); value.InnerText = "x";', null, true],
        ['var root = (FreshXml)_context.Variables["A"].Value; var value = root.SelectSingleNode("."); value.InnerText = "x";'],
    ];
    const additionalCode = 'class FreshXml { public XmlNode SelectSingleNode(string path) => new XmlDocument(); }';
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result).map(({ value, operation }) => [value, operation]), cases[i][2] ? [] : [['A', 'call']], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(({ code, offset }) => [code, offset]),
            cases[i][1] ? [['unresolved-value-source', cases[i][0].indexOf(cases[i][1])]] : [], cases[i][0]);
    }
});

test('delegate storage preserves detached results and getter semantics', async () => {
    const source = '_context.XmlVariables["A"].Value';
    const cases = [
        { code: `Func<XmlNode>[] readers = { () => ${source}.CloneNode(true) }; var value = readers[0]();` },
        { code: `var readers = new System.Collections.Generic.List<Func<XmlNode>>(); readers.Add(() => ${source}.CloneNode(true)); var value = readers[0]();` },
        { code: `Func<XmlNode> a = () => ${source}.CloneNode(true); Func<XmlNode> b = () => new XmlDocument(); var value = (a + b)();` },
        { code: `Func<XmlNode> reader = () => new XmlDocument(); var value = reader(); reader = () => ${source};` },
        { code: `var readers = new Readers(); readers[0] = () => ${source}; var value = readers[0]();`, additionalCode: 'class Readers { public Func<XmlNode> this[int index] { get { return () => new XmlDocument(); } set {} } }' },
        { code: `var readers = new Readers(); readers[0] = () => ${source}; var value = readers[0]();`, additionalCode: 'class Readers { Func<XmlNode> stored; public Func<XmlNode> this[int index] { get { return stored; } set { stored = value; } } }', note: true },
        { code: `Func<XmlNode>[] readers = { () => ${source} }; var value = readers[0]();`, note: true },
    ];
    const results = await analyzeExpressions(cases.map(({ code, additionalCode = '' }) => ({ code: code + ' value.InnerXml = "x"; return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.ok(effects(result).every(ref => ref.operation === 'call'), cases[i].code);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]),
            cases[i].note ? [['unresolved-value-source', cases[i].code.length + 1]] : [], cases[i].code);
    }
});

test('helper population and returned aliases preserve storage without joining separate allocations', async () => {
    const source = '() => _context.XmlVariables["A"].Value';
    const helpers = 'void Store(Func<XmlElement> reader, Func<XmlElement>[] values) { Assign(values, reader); } void Assign(Func<XmlElement>[] values, Func<XmlElement> reader) { values[0] = reader; } Func<XmlElement>[] Same(Func<XmlElement>[] input) { return input; } Func<XmlElement>[] Fresh() { return new Func<XmlElement>[1]; }';
    const cases = [
        { code: `var readers = new Func<XmlElement>[1]; Store(${source}, readers);`, note: true },
        { code: `var readers = new Func<XmlElement>[1]; Store(values: readers, reader: ${source});`, note: true },
        { code: `var readers = new Func<XmlElement>[1]; var copy = Same(readers); copy[0] = ${source};`, note: true },
        { code: `var readers = new Func<XmlElement>[1]; var copy = Same(Same(readers)); Store(${source}, copy);`, note: true },
        { code: `var readers = Fresh(); var other = Fresh(); Store(${source}, other);` },
        { code: `var readers = Fresh(); var other = Fresh(); Store(() => new XmlDocument().CreateElement("Fresh"), other); Store(${source}, readers);`, note: true },
        { code: `var readers = new System.Collections.Generic.List<Func<XmlElement>>(); readers.AddRange(new Func<XmlElement>[] { ${source} });`, note: true },
        { code: `var readers = new System.Collections.Generic.List<Func<XmlElement>>(); readers.InsertRange(0, new Func<XmlElement>[] { ${source} });`, note: true },
        { code: `var readers = new Func<XmlElement>[1]; var copy = Same(readers); copy = Fresh(); Store(${source}, copy);` },
        { code: `var input = new Converted(); input[0] = ${source}; var readers = Convert(input);`, additionalCode: 'class Converted { Func<XmlElement> stored; public Func<XmlElement> this[int index] { get { return stored; } set { stored = value; } } public static implicit operator Func<XmlElement>[](Converted input) { return new Func<XmlElement>[] { () => new XmlDocument().CreateElement("Fresh") }; } } Func<XmlElement>[] Convert(Converted input) { return input; }' },
    ];
    const results = await analyzeExpressions(cases.map(({ code, additionalCode = helpers }) => ({ code: code + ' var value = readers[0](); value.InnerText = "x"; return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i].code);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]),
            cases[i].note ? [['unresolved-value-source', cases[i].code.length + ' var value = readers[0](); '.length]] : [], cases[i].code);
    }
});

test('container replacement respects slots, conditional writes and previously captured readers', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const array = `Func<XmlElement>[] readers = { ${related}, ${fresh} };`;
    const list = `var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${related} };`;
    const cases = [
        [array + ' var value = readers[1]();', false],
        [array + ` readers[0] = ${fresh}; var value = readers[0]();`, false],
        [array + ` readers[1] = ${fresh}; var value = readers[0]();`, true],
        [array + ` if (DateTime.Now.Ticks > 0) readers[0] = ${fresh}; var value = readers[0]();`, true],
        [array + ` var alias = readers; alias[0] = ${fresh}; var value = readers[0]();`, false],
        [array + ` var other = new Func<XmlElement>[1]; var alias = DateTime.Now.Ticks > 0 ? readers : other; alias[0] = ${fresh}; var value = readers[0]();`, true],
        [array + ` var saved = readers[0]; readers[0] = ${fresh}; var value = saved();`, true],
        [list + ` readers.Clear(); readers.Add(${fresh}); var value = readers[0]();`, false],
        [list + ` readers.Clear(); readers.Add(${related}); var value = readers[0]();`, true],
        [list + ' var value = readers[0](); readers.Clear();', true],
        [list + ' if (DateTime.Now.Ticks > 0) readers.Clear(); var value = readers[0]();', true],
        [`var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${fresh}, ${related} }; readers.Insert(0, ${fresh}); var value = readers[2]();`, true],
        [`Func<XmlElement>[] source = { ${related} }; Func<XmlElement>[] readers = { ${fresh} }; Array.Copy(source, readers, 0); var value = readers[0]();`, false],
        [`Func<XmlElement>[] source = { ${related}, ${fresh} }; var readers = new Func<XmlElement>[1]; Array.Copy(source, 1, readers, 0, 1); var value = readers[0]();`, false],
        [`Func<XmlElement>[] source = { ${related} }; var readers = new Func<XmlElement>[1]; Array.Copy(source, readers, 1); source[0] = ${fresh}; var value = readers[0]();`, true],
        [`Func<XmlElement>[] source = { ${fresh} }; var readers = new Func<XmlElement>[1]; Array.Copy(source, readers, 1); source[0] = ${related}; var value = readers[0]();`, false],
        [`Func<XmlElement>[] readers = { ${related} }; Func<XmlElement>[] source = { ${fresh} }; Array.Copy(source, readers, 1); var value = readers[0]();`, false],
        [`Func<XmlElement>[] source = { ${related} }; var readers = new Func<XmlElement>[1]; Array.ConstrainedCopy(source, 0, readers, 0, 1); var value = readers[0]();`, true],
        [`var list = new System.Collections.Generic.List<Func<XmlElement>> { ${related} }; var readers = list.ToArray(); list.Clear(); var value = readers[0]();`, true],
        [`var list = new System.Collections.Generic.List<Func<XmlElement>> { ${fresh} }; var readers = list.ToArray(); list.Clear(); list.Add(${related}); var value = readers[0]();`, false],
        [`Func<XmlElement>[] original = { ${related} }; var readers = (Func<XmlElement>[])original.Clone(); original[0] = ${fresh}; var value = readers[0]();`, true],
        [`Func<XmlElement>[] original = { ${fresh} }; var readers = (Func<XmlElement>[])original.Clone(); original[0] = ${related}; var value = readers[0]();`, false],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode: '' })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]),
            cases[i][1] ? [['unresolved-value-source', cases[i][0].length + 1]] : [], cases[i][0]);
    }
});

test('separate objects do not share member notes while aliases and uncertain receivers retain them', async () => {
    const source = '_context.XmlVariables["A"].Value';
    const setup = `var related = new Holder(); related.Value = ${source};`;
    const cases = [
        [setup + ' var unrelated = new Holder(); unrelated.Value = new XmlDocument().CreateElement("Fresh"); var value = unrelated.Value;', false],
        [setup + ' var alias = related; var value = alias.Value;', true],
        [setup + ' var unrelated = new Holder(); var choice = DateTime.Now.Ticks > 0 ? related : unrelated; var value = choice.Value;', true],
        [`var related = Fresh(); related.Value = ${source}; var unrelated = Fresh(); unrelated.Value = new XmlDocument().CreateElement("Fresh"); var value = unrelated.Value;`, false],
        [`var related = new Holder(); related.Reader = () => ${source}; var unrelated = new Holder(); unrelated.Reader = () => new XmlDocument().CreateElement("Fresh"); var value = unrelated.Reader();`, false],
        [`var related = new Holder(); related.Reader = () => ${source}; var alias = related; var value = alias.Reader();`, true],
    ];
    const additionalCode = 'class Holder { public XmlElement Value; public Func<XmlElement> Reader; } Holder Fresh() { return new Holder(); }';
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]),
            cases[i][1] ? [['unresolved-value-source', cases[i][0].length + 1]] : [], cases[i][0]);
    }
});

test('ref and out replacements retain captured arguments without merging calls', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const helpers = 'void Replace(ref Func<XmlElement>[] values, Func<XmlElement> reader) { values = new Func<XmlElement>[] { () => reader() }; } void Set(out Func<XmlElement>[] values, Func<XmlElement> reader) { values = new Func<XmlElement>[] { reader }; } void Direct(ref Func<XmlElement> target, Func<XmlElement> reader) { target = reader; } void Multiple(ref Func<XmlElement>[] values, Func<XmlElement> reader) { var result = new Func<XmlElement>[1]; result[0] = reader; values = result; }';
    const cases = [
        [`var readers = new Func<XmlElement>[1]; Replace(ref readers, ${related}); var value = readers[0]();`, true],
        [`var readers = new Func<XmlElement>[1]; Replace(ref readers, ${related}); Replace(ref readers, ${fresh}); var value = readers[0]();`, false],
        [`var other = new Func<XmlElement>[1]; var readers = new Func<XmlElement>[1]; Replace(ref other, ${related}); Replace(ref readers, ${fresh}); var value = readers[0]();`, false],
        [`var readers = new Func<XmlElement>[1]; Set(out readers, ${related}); var value = readers[0]();`, true],
        [`Func<XmlElement> reader = ${fresh}; Direct(ref reader, ${related}); var value = reader();`, true],
        [`Func<XmlElement>[] readers = { ${related} }; Multiple(ref readers, ${fresh}); var value = readers[0]();`, false],
        [`var readers = new Func<XmlElement>[1]; Multiple(ref readers, ${related}); var value = readers[0]();`, true],
    ];
    const results = await analyzeExpressions(cases.map(([code]) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode: helpers })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]),
            cases[i][1] ? [['unresolved-value-source', cases[i][0].length + 1]] : [], cases[i][0]);
    }
});

test('ref helper exit paths retain incoming values and discard superseded assignments', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const cases = [
        { initial: related, body: `if (DateTime.Now.Ticks > 0) return; values = new Func<XmlElement>[] { ${fresh} };`, note: true },
        { initial: related, body: `if (DateTime.Now.Ticks > 0) { values = new Func<XmlElement>[] { ${fresh} }; return; } values = new Func<XmlElement>[] { ${fresh} };` },
        { initial: fresh, body: `values = new Func<XmlElement>[] { reader }; if (DateTime.Now.Ticks > 0) return; values = new Func<XmlElement>[] { ${fresh} };`, note: true },
        { initial: fresh, body: `values = new Func<XmlElement>[] { reader }; values = new Func<XmlElement>[] { ${fresh} };` },
        { initial: fresh, body: 'Assign(ref values, reader);', note: true },
        { initial: related, body: `Assign(ref values, ${fresh});` },
        { initial: fresh, body: 'if (DateTime.Now.Ticks > 0) Assign(ref values, reader);', note: true },
        { initial: related, body: `if (DateTime.Now.Ticks > 0) return; Assign(ref values, ${fresh});`, note: true },
        { initial: fresh, body: `Assign(ref values, reader); Assign(ref values, ${fresh});` },
        { initial: related, body: 'var saved = values; values = saved;', note: true },
        { initial: fresh, body: 'Forward(ref values, reader);', note: true },
        { initial: related, body: `switch (DateTime.Now.Day) { case 1: return; } values = new Func<XmlElement>[] { ${fresh} };`, note: true },
    ];
    const requests = cases.map(({ initial, body }) => ({
        code: `Func<XmlElement>[] readers = { ${initial} }; Replace(ref readers, ${related}); var value = readers[0](); value.InnerText = "x"; return null;`,
        additionalCode: `void Replace(ref Func<XmlElement>[] values, Func<XmlElement> reader) { ${body} } void Assign(ref Func<XmlElement>[] target, Func<XmlElement> getter) { target = new Func<XmlElement>[] { getter }; } void Forward(ref Func<XmlElement>[] target, Func<XmlElement> getter) { Assign(ref target, getter); }`,
    }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i].body);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]), cases[i].note
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i].body);
    }
});

test('member reads use preceding assignments while preserving aliases and uncertain control flow', async () => {
    const source = '_context.XmlVariables["A"].Value';
    const fresh = 'new XmlDocument().CreateElement("Fresh")';
    const cases = [
        [`var holder = new Holder(); holder.Value = ${source}; holder.Value = ${fresh}; var value = holder.Value;`, false],
        [`var holder = new Holder(); holder.Value = ${source}; var value = holder.Value; holder.Value = ${fresh};`, true],
        [`var holder = new Holder(); holder.Value = ${fresh}; var value = holder.Value; holder.Value = ${source};`, false],
        [`var holder = new Holder(); holder.Value = ${source}; if (DateTime.Now.Ticks > 0) holder.Value = ${fresh}; var value = holder.Value;`, true],
        [`var holder = new Holder(); holder.Value = ${source}; var alias = holder; alias.Value = ${fresh}; var value = holder.Value;`, false],
        [`var holder = new Holder(); holder.Value = ${source}; var other = new Holder(); var choice = DateTime.Now.Ticks > 0 ? holder : other; choice.Value = ${fresh}; var value = holder.Value;`, true],
        [`var holder = new Holder(); holder.Property = ${source}; holder.Property = ${fresh}; var value = holder.Property;`, false],
        [`var holder = new Holder(); holder.Reader = () => ${source}; holder.Reader = () => ${fresh}; var value = holder.Reader();`, false],
        [`var holder = new Holder(); holder.Reader = () => ${source}; var saved = holder.Reader; holder.Reader = () => ${fresh}; var value = saved();`, true],
        [`var holder = new Holder(); holder.Reader = () => ${fresh}; var value = holder.Reader(); holder.Reader = () => ${source};`, false],
        [`var holder = new Holder(); void Populate() { holder.Value = ${source}; } holder.Value = ${fresh}; Populate(); var value = holder.Value;`, true],
    ];
    const requests = cases.map(([code]) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode: 'class Holder { public XmlElement Value; public XmlElement Property { get; set; } public Func<XmlElement> Reader; }' }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]), cases[i][1]
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('nested copies retain ranges and bindings, and list replacements respect saved readers and reordering', async () => {
    const source = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const array = `Func<XmlElement>[] source = { ${source}, ${fresh} }; var readers = new Func<XmlElement>[1];`;
    const list = `var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${source}, ${fresh} };`;
    const cases = [
        [array + ' Copy(source, readers, 1, 0, 1); var value = readers[0]();', false],
        [array + ' Copy(source, readers, 0, 0, 1); var value = readers[0]();', true],
        [array + ' Forward(source, readers, 1); var value = readers[0]();', false],
        [array + ' Forward(source, readers, 0); var value = readers[0]();', true],
        [array + ' Copy(destination: readers, source: source, count: 1, destinationIndex: 0, sourceIndex: 1); var value = readers[0]();', false],
        [array + ` Copy(source, readers, 0, 0, 1); source[0] = ${fresh}; var value = readers[0]();`, true],
        [list + ` readers[0] = ${fresh}; var value = readers[0]();`, false],
        [list + ` var saved = readers[0]; readers[0] = ${fresh}; var value = saved();`, true],
        [list + ` if (DateTime.Now.Ticks > 0) readers[0] = ${fresh}; var value = readers[0]();`, true],
        [`var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${fresh}, ${source} }; readers[0] = ${fresh}; readers.Reverse(); var value = readers[0]();`, true],
    ];
    const additionalCode = 'void Copy(Func<XmlElement>[] source, Func<XmlElement>[] destination, int sourceIndex, int destinationIndex, int count) { Array.Copy(source, sourceIndex, destination, destinationIndex, count); } void Forward(Func<XmlElement>[] source, Func<XmlElement>[] destination, int index) { Copy(source, destination, index, 0, 1); }';
    const requests = cases.map(([code]) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]), cases[i][1]
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('generic helper declarations and parenthesized ref arguments retain their actual bindings', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const cases = [
        [`Func<XmlElement>[] readers = { ${fresh} }; Set(ref readers, ${related});`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Populate(readers, ${related});`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Forward(ref readers, ${related});`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Set(ref ((readers)), ${related});`, true],
        [`Func<XmlElement>[] readers; Init(out (readers), ${related});`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Helpers<Func<XmlElement>>.Set(ref readers, ${related});`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; var other = new Func<XmlElement>[1]; Set(ref other, ${related}); Set(ref readers, ${fresh});`, false],
        [`Func<XmlElement>[] readers = { ${related} }; Set(ref ((readers)), ${fresh});`, false],
    ];
    const additionalCode = 'void Set<T>(ref T[] target, T item) { target = new T[] { item }; } void Populate<T>(T[] target, T item) { target[0] = item; } void Forward<T>(ref T[] target, T item) { Set(ref (target), item); } void Init<T>(out T[] target, T item) { target = new T[] { item }; } class Helpers<T> { public static void Set(ref T[] target, T item) { target = new T[] { item }; } }';
    const requests = cases.map(([code]) => ({ code: code + ' var value = readers[0](); value.InnerText = "x"; return null;', additionalCode }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]), cases[i][1]
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('array operations preserve ordering and the contents present before each copy or reversal', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const cases = [
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; readers[0] = ${fresh}; Array.Reverse(readers);`, true],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh} }; readers[0] = ${fresh}; Array.Reverse(readers);`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; Array.Reverse(readers); Array.Reverse(readers);`, false],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh}, ${fresh} }; Array.Reverse(readers, 1, 2);`, true],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; Array.Reverse(readers, 0, 0);`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; int start = DateTime.Now.Day % 2; Array.Reverse(readers, start, 1);`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; int count = DateTime.Now.Day % 2 + 1; Array.Reverse(readers, 0, count);`, true],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; Reverse(readers);`, true],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; Reverse(readers); readers[0] = ${fresh};`, false],
        [`Func<XmlElement>[] source = { ${related} }; Func<XmlElement>[] fresh = { ${fresh} }; var readers = new Func<XmlElement>[1]; Fill(source, fresh, readers);`, false],
        [`Func<XmlElement>[] source = { ${related} }; Func<XmlElement>[] fresh = { ${fresh} }; var readers = new Func<XmlElement>[1]; Fill(fresh, source, readers);`, true],
        [`Func<XmlElement>[] source = { ${related} }; Func<XmlElement>[] fresh = { ${fresh} }; var readers = new Func<XmlElement>[1]; Conditional(source, fresh, readers);`, true],
        [`Func<XmlElement>[] source = { ${fresh} }; var readers = new Func<XmlElement>[1]; PopulateThenCopy(source, readers, ${related});`, true],
        [`Func<XmlElement>[] readers = { ${related} }; Func<XmlElement>[] fresh = { ${fresh} }; Copy(fresh, readers);`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; Array.Copy(readers, 1, readers, 0, 1);`, true],
    ];
    const additionalCode = `void Reverse<T>(T[] values) { Array.Reverse(values); } void Fill<T>(T[] first, T[] second, T[] target) { Array.Copy(first, target, 1); Array.Copy(second, target, 1); } void Copy<T>(T[] source, T[] target) { Array.Copy(source, target, 1); } void Conditional<T>(T[] first, T[] second, T[] target) { Array.Copy(first, target, 1); if (DateTime.Now.Ticks > 0) return; Array.Copy(second, target, 1); } void PopulateThenCopy(Func<XmlElement>[] source, Func<XmlElement>[] target, Func<XmlElement> reader) { source[0] = reader; Array.Copy(source, target, 1); source[0] = ${fresh}; }`;
    const requests = cases.map(([code]) => ({ code: code + ' var value = readers[0](); value.InnerText = "x"; return null;', additionalCode }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]), cases[i][1]
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('metadata reads and initialized reference fields do not retain discarded values', async () => {
    const source = '_context.XmlVariables["A"].Value';
    const fresh = 'new XmlDocument().CreateElement("Fresh")';
    const cases = [
        { code: `Func<XmlElement>[] readers = { () => ${source} }; Replace(ref readers); var value = readers[0]();`, additionalCode: `void Replace(ref Func<XmlElement>[] values) { var count = values.Length; values = new Func<XmlElement>[] { () => ${fresh} }; }` },
        { code: `Func<XmlElement>[] readers = { () => ${source} }; Replace(ref readers); var value = readers[0]();`, additionalCode: 'void Replace(ref Func<XmlElement>[] values) { var saved = values; var count = values.Length; values = saved; }', note: true },
        { code: `var holder = new Holder { Value = ${source} }; holder.Value = ${fresh}; var value = holder.Value;` },
        { code: `var holder = new Holder { Value = ${source} }; var value = holder.Value; holder.Value = ${fresh};`, note: true },
        { code: `var holder = new Holder { Value = ${source} }; var alias = holder; alias.Value = ${fresh}; var value = holder.Value;` },
        { code: `var holder = new Holder { Value = ${source} }; if (DateTime.Now.Ticks > 0) holder.Value = ${fresh}; var value = holder.Value;`, note: true },
        { code: `var holder = new Holder { Property = ${source} }; holder.Property = ${fresh}; var value = holder.Property;` },
        { code: `var holder = new Holder { Value = ${source}, Property = ${fresh} }; var value = holder.Property;` },
    ];
    const requests = cases.map(({code,additionalCode='class Holder { public XmlElement Value; public XmlElement Property { get; set; } }'}) => ({ code: code + ' value.InnerText = "x"; return null;', additionalCode }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i].code);
        assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.offset]), cases[i].note
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i].code);
    }
});

test('array fills, instance copies and sorts preserve ranges, snapshots and later replacements', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const cases = [
        [`Func<XmlElement>[] source = { ${related} }; Func<XmlElement>[] readers = { ${fresh} }; Copy(source, readers);`, true],
        [`Func<XmlElement>[] source = { ${fresh} }; Func<XmlElement>[] readers = { ${related} }; source.CopyTo(readers, 0);`, false],
        [`Func<XmlElement>[] source = { ${related} }; Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; source.CopyTo(readers, 1);`, false],
        [`Func<XmlElement>[] source = { ${related} }; var readers = new Func<XmlElement>[1]; source.CopyTo(readers, 0); source[0] = ${fresh};`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Fill(readers, ${related}, 0);`, false],
        [`Func<XmlElement>[] readers = { ${fresh} }; Fill(readers, ${related}, 1);`, true],
        [`Func<XmlElement>[] readers = { ${related}, ${related} }; Array.Fill(readers, ${fresh}, 0, 1);`, false],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh} }; Array.Fill(readers, ${fresh}, 1, 1);`, true],
        [`Func<XmlElement>[] readers = { ${related} }; if (DateTime.Now.Ticks > 0) Array.Fill(readers, ${fresh});`, true],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; readers[1] = ${fresh}; Array.Sort(readers, (a,b) => 0);`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; Array.Sort(readers, (a,b) => 0); readers[0] = ${fresh};`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related}, ${fresh} }; Array.Sort(readers, 1, 2, System.Collections.Generic.Comparer<Func<XmlElement>>.Create((a,b) => 0));`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; int[] keys = { 2, 1 }; Array.Sort(keys, readers);`, true],
    ];
    const additionalCode = 'void Copy<T>(T[] source, T[] target) { source.CopyTo(target, 0); } void Fill<T>(T[] target, T value, int count) { Array.Fill(target, value, 0, count); }';
    const requests = cases.map(([code]) => ({code: code + ' var value = readers[0](); value.InnerText = "x"; return null;', additionalCode}));
    const results = await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]), cases[i][1]
            ? [['unresolved-value-source', requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('ref element assignments follow the captured slot and ref reassignment', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const cases = [
        [`Func<XmlElement>[] readers = { ${fresh} }; ref var slot = ref readers[0]; slot = ${related};`, true],
        [`Func<XmlElement>[] readers = { ${related} }; ref var slot = ref (readers[0]); slot = ${fresh};`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; ref var slot = ref readers[0]; slot = ref readers[1]; slot = ${related};`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; ref var slot = ref readers[1]; slot = ref readers[0]; slot = ${related};`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; ref var slot = ref readers[0]; readers = new Func<XmlElement>[] { ${fresh} }; slot = ${related};`, false],
        [`Func<XmlElement>[] readers = { ${fresh} }; ref var first = ref readers[0]; ref var second = ref first; second = ${related};`, true],
        [`Func<XmlElement>[] readers = { ${related} }; ref var slot = ref readers[0]; if (DateTime.Now.Ticks > 0) slot = ${fresh};`, true],
        [`Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; ref var slot = ref readers[0]; if (DateTime.Now.Ticks > 0) slot = ref readers[1]; slot = ${related};`, true],
    ];
    const requests=cases.map(([code])=>({code:code+' var value = readers[0](); value.InnerText = "x"; return null;',additionalCode:''}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]), cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('list removals preserve duplicates, saved readers and uncertain control flow', async () => {
    const related = '() => _context.XmlVariables["A"].Value';
    const fresh = '() => new XmlDocument().CreateElement("Fresh")';
    const list = 'new System.Collections.Generic.List<Func<XmlElement>>';
    const cases = [
        [`var readers = ${list} { ${related}, ${fresh} }; readers.RemoveAt(0); var value = readers[0]();`, false],
        [`Func<XmlElement> source = ${related}; var readers = ${list} { source, source, ${fresh} }; readers.Remove(source); var value = readers[0]();`, true],
        [`Func<XmlElement> source = ${related}; var readers = ${list} { source, source, ${fresh} }; readers.Remove(source); readers.Remove(source); var value = readers[0]();`, false],
        [`Func<XmlElement> source = ${related}; Func<XmlElement> other = ${fresh}; var readers = ${list} { source, other }; readers.Remove(other); var value = readers[0]();`, true],
        [`var readers = ${list} { ${related}, ${fresh} }; var saved = readers[0]; readers.RemoveAt(0); var value = saved();`, true],
        [`var readers = ${list} { ${related}, ${fresh} }; if (DateTime.Now.Ticks > 0) readers.RemoveAt(0); var value = readers[0]();`, true],
        [`var readers = ${list} { ${related}, ${fresh} }; RemoveFirst(readers); var value = readers[0]();`, false],
        [`var readers = ${list} { ${related}, ${fresh} }; readers.RemoveAt(0); readers.Insert(0, ${related}); var value = readers[0]();`, true],
        [`var readers = ${list} { ${related}, ${fresh} }; var alias = readers; alias.RemoveAt(0); var value = readers[0]();`, false],
        [`var readers = ${list} { ${related}, ${fresh} }; readers.Reverse(); readers.RemoveAt(1); var value = readers[0]();`, false],
    ];
    const requests=cases.map(([code])=>({code:code+' value.InnerText = "x"; return null;',additionalCode:'void RemoveFirst<T>(System.Collections.Generic.List<T> values) { values.RemoveAt(0); }'}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result), [], cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]), cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [], cases[i][0]);
    }
});

test('helper field writes keep per-call bindings, object identities and replacement order', async () => {
    const source='_context.XmlVariables["A"].Value';
    const fresh='new XmlDocument().CreateElement("Fresh")';
    const setup='var holder = new Holder<XmlElement>(); ';
    const cases=[
        [`Set(holder, ${source});`, true],
        [`Forward(holder, ${source});`, true],
        [`Set(holder, ${source}); Set(holder, ${fresh});`, false],
        [`Set(holder, ${source}); holder.Value = ${fresh};`, false],
        [`holder.Value = ${source}; Set(holder, ${fresh});`, false],
        [`var other = new Holder<XmlElement>(); Set(other, ${source}); Set(holder, ${fresh});`, false],
        [`var alias = holder; Set(alias, ${source});`, true],
        [`Set(holder, ${source}); Conditional(holder, ${fresh});`, true],
        [`Set(holder, ${source}); Early(holder, ${fresh});`, true],
        [`Set(holder, ${source}); Optional(holder, ${fresh});`, true],
        [`Set(holder, ${source}); ShortCircuit(holder, ${fresh});`, true],
        [`SetProperty(holder, ${source});`, false],
        [`Set(holder, ${source}); var value = holder.Value; Set(holder, ${fresh}); value.InnerText = "x"; return null;`, true, true],
    ];
    const additionalCode='class Holder<T> { public T Value; public T Property { get; set; } } void Set<T>(Holder<T> target, T item) { target.Value = item; } void Forward<T>(Holder<T> target, T item) { Set(target, item); } void SetProperty<T>(Holder<T> target, T item) { target.Property = item; } void Conditional<T>(Holder<T> target, T item) { if (DateTime.Now.Ticks > 0) target.Value = item; } void Early<T>(Holder<T> target, T item) { if (DateTime.Now.Ticks > 0) return; target.Value = item; } void Optional<T>(Holder<T> target, T item) { var value = DateTime.Now.Ticks > 0 ? (target.Value = item) : default(T); } void ShortCircuit<T>(Holder<T> target, T item) { var changed = DateTime.Now.Ticks > 0 && Assign(target, item); } bool Assign<T>(Holder<T> target, T item) { target.Value = item; return true; }';
    const requests=cases.map(([code,,complete])=>({code:setup+code+(complete?'':' var value = holder.Value; value.InnerText = "x"; return null;'),additionalCode}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.ok(result.references.every(ref=>!['write','readwrite'].includes(ref.access)),cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]),cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [],cases[i][0]);
    }
});

test('helper member inputs retain the owning object and the time each value was read', async () => {
    const source='_context.XmlVariables["A"].Value';
    const fresh='new XmlDocument().CreateElement("Fresh")';
    const prefix=`var related = new Holder { Value = ${source}, Property = ${source} }; var unrelated = new Holder { Value = ${fresh}, Property = ${fresh} }; var target = new Holder(); `;
    const cases=[
        ['Set(target, unrelated.Value);', false],
        ['Set(target, related.Value);', true],
        ['Set(target, unrelated.Property);', false],
        ['Copy(target, unrelated);', false],
        ['Copy(target, related);', true],
        [`Copy(target, unrelated); unrelated.Value = ${source};`, false],
        [`Copy(target, related); related.Value = ${fresh};`, true],
        ['CopyAndReplace(target, related);', true],
        [`CopyThenInstall(target, unrelated, ${source});`, false],
        ['target = related; Set(target, target.Value);', true],
        ['target = unrelated; Set(target, target.Value);', false],
    ];
    const additionalCode=`class Holder { public XmlElement Value; public XmlElement Property {get;set;} } void Set(Holder target, XmlElement value) { target.Value = value; } void Copy(Holder target, Holder source) { target.Value = source.Value; } void CopyAndReplace(Holder target, Holder source) { target.Value = source.Value; source.Value = ${fresh}; } void CopyThenInstall(Holder target, Holder source, XmlElement value) { target.Value = source.Value; source.Value = value; }`;
    const requests=cases.map(([code])=>({code:prefix+code+' var value = target.Value; value.InnerText = "x"; return null;',additionalCode}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.ok(result.references.every(ref=>!['write','readwrite'].includes(ref.access)),cases[i][0]);
        assert.equal(result.diagnostics.some(issue=>issue.code==='unresolved-value-source' && issue.offset===requests[i].code.indexOf('value.InnerText')),cases[i][1],cases[i][0]);
    }
});

test('instance helper writes bind implicit and explicit receivers without mixing calls', async () => {
    const source='_context.XmlVariables["A"].Value';
    const fresh='new XmlDocument().CreateElement("Fresh")';
    const prefix='var related = new Holder<XmlElement>(); var target = new Holder<XmlElement>(); ';
    const cases=[
        [`related.Store(${source}); target.Store(${fresh});`, false],
        [`target.Store(${source});`, true],
        [`target.Store(${source}); target.Store(${fresh});`, false],
        [`target.Forward(${source});`, true],
        [`related.Forward(${source}); target.Explicit(${fresh});`, false],
        [`target.Explicit(${source});`, true],
        [`related.Store(${source}); target.CopyFrom(related); related.Store(${fresh});`, true],
        [`related.Store(${source}); var unrelated = new Holder<XmlElement>(); unrelated.Store(${fresh}); target.CopyFrom(unrelated);`, false],
        [`target.Store(${source}); target.CopyFrom(target);`, true],
        [`related.Store(${source}); target.Store(${fresh}); target.CopyFrom(target);`, false],
    ];
    const additionalCode='class Holder<T> { public T Value; public void Store(T value) { Value = value; } public void Forward(T value) { Store(value); } public void Explicit(T value) { this.Store(value); } public void CopyFrom(Holder<T> other) { this.Value = other.Value; } }';
    const requests=cases.map(([code])=>({code:prefix+code+' var value = target.Value; value.InnerText = "x"; return null;',additionalCode}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.ok(result.references.every(ref=>!['write','readwrite'].includes(ref.access)),cases[i][0]);
        assert.equal(result.diagnostics.some(issue=>issue.code==='unresolved-value-source' && issue.offset===requests[i].code.indexOf('value.InnerText')),cases[i][1],cases[i][0]);
    }
});

test('conditional ref targets keep alternatives without assuming a selected slot', async () => {
    const related='() => _context.XmlVariables["A"].Value';
    const fresh='() => new XmlDocument().CreateElement("Fresh")';
    const cases=[
        [`Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; ref var slot = ref (choice ? ref readers[0] : ref readers[1]); slot = ${related};`, true],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh} }; ref var slot = ref (choice ? ref readers[0] : ref readers[1]); slot = ${fresh};`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Func<XmlElement>[] other = { ${fresh}, ${fresh} }; ref var slot = ref (choice ? ref other[0] : ref other[1]); slot = ${related};`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; ref var slot = ref (choice ? ref readers[0] : ref readers[1]); slot = ${related}; readers[0] = ${fresh};`, false],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh} }; ref var slot = ref (choice ? ref readers[0] : ref readers[1]); slot = ref readers[0]; slot = ${fresh};`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${fresh} }; ref var slot = ref readers[1]; slot = ref (choice ? ref readers[0] : ref readers[1]); slot = ${related};`, true],
    ];
    const requests=cases.map(([code])=>({code:'bool choice = DateTime.Now.Ticks > 0; '+code+' var value = readers[0](); value.InnerText = "x"; return null;',additionalCode:''}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result),[],cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]),cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [],cases[i][0]);
    }
});

test('tuple element assignments preserve sibling values and evaluate inputs before writes', async () => {
    const related='() => _context.XmlVariables["A"].Value';
    const fresh='() => new XmlDocument().CreateElement("Fresh")';
    const cases=[
        [`Func<XmlElement>[] readers = { ${fresh} }; int count; (readers[0], count) = (${related}, 1); var value = readers[0]();`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Func<XmlElement> ignored; (ignored, readers[0]) = (${related}, ${fresh}); var value = readers[0]();`, false],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh} }; (readers[0], readers[1]) = (${fresh}, ${related}); var value = readers[0]();`, false],
        [`Func<XmlElement>[] readers = { ${fresh} }; Func<XmlElement>[] other = { ${fresh} }; int count; (readers[0], (other[0], count)) = (${related}, (${fresh}, 1)); var value = readers[0]();`, true],
        [`Func<XmlElement>[] readers = { ${fresh} }; Func<XmlElement>[] other = { ${fresh} }; int count; (readers[0], (other[0], count)) = (${fresh}, (${related}, 1)); var value = readers[0]();`, false],
        [`Func<XmlElement>[] readers = { ${related}, ${fresh} }; (readers[0], readers[1]) = (readers[1], readers[0]); var value = readers[0]();`, false],
        [`Func<XmlElement>[] readers = { ${fresh}, ${related} }; (readers[0], readers[1]) = (readers[1], readers[0]); var value = readers[0]();`, true],
        [`var readers = new System.Collections.Generic.List<Func<XmlElement>> { ${related}, ${fresh} }; Func<XmlElement> ignored; (readers[0], ignored) = (${fresh}, ${related}); readers.RemoveAt(1); var value = readers[0]();`, false],
        [`Func<XmlElement>[] readers = { ${related} }; var saved = readers[0]; int count; (readers[0], count) = (${fresh}, 1); var value = saved();`, true],
    ];
    const requests=cases.map(([code])=>({code:code+' value.InnerText = "x"; return null;',additionalCode:''}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result),[],cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]),cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [],cases[i][0]);
    }
});

test('nested receiver identities preserve replacements, aliases and saved children', async () => {
    const source='_context.XmlVariables["A"].Value';
    const fresh='new XmlDocument().CreateElement("Fresh")';
    const cases=[
        [`var box = new Wrapper { Child = new Holder() }; box.Child.Store(${source}); var other = new Wrapper { Child = new Holder() }; other.Child.Store(${fresh}); var value = other.Child.Value;`,false],
        [`var box = new Wrapper { Child = new Holder() }; box.Child.Store(${source}); box.Child = new Holder { Value = ${fresh} }; var value = box.Child.Value;`,false],
        [`var box = new Wrapper { Child = new Holder() }; box.Child.Store(${source}); var saved = box.Child; box.Child = new Holder { Value = ${fresh} }; var value = saved.Value;`,true],
        [`var box = new Wrapper { Child = new Holder() }; var alias = box; alias.Child.Store(${source}); var value = box.Child.Value;`,true],
        [`var child = new Holder(); var box = new Wrapper { Child = child }; var other = new Wrapper { Child = child }; box.Child.Store(${source}); var value = other.Child.Value;`,true],
        [`var box = new Wrapper { Child = new Holder() }; box.Child.Store(${source}); box.Child.Store(${fresh}); var value = box.Child.Value;`,false],
        [`var box = new Wrapper { Child = new Holder() }; box.Child.Store(${fresh}); box.Child.Store(${source}); var value = box.Child.Value;`,true],
        [`var box = new Wrapper { Child = new Holder() }; box.Child.Store(${source}); if (DateTime.Now.Ticks > 0) box.Child = new Holder { Value = ${fresh} }; var value = box.Child.Value;`,true],
    ];
    const additionalCode='class Holder { public XmlElement Value; public void Store(XmlElement value) { Value = value; } } class Wrapper { public Holder Child; }';
    const requests=cases.map(([code])=>({code:code+' value.InnerText = "x"; return null;',additionalCode}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.ok(result.references.every(ref=>!['write','readwrite'].includes(ref.access)),cases[i][0]);
        assert.equal(result.diagnostics.some(issue=>issue.code==='unresolved-value-source' && issue.offset===requests[i].code.indexOf('value.InnerText')),cases[i][1],cases[i][0]);
    }
});

test('method group calls preserve argument binding, receiver capture and replacement order', async () => {
    const source='_context.XmlVariables["A"].Value';
    const fresh='new XmlDocument().CreateElement("Fresh")';
    const prefix=`var holder = new Holder { Value = ${fresh} }; `;
    const cases=[
        [`Action<XmlElement> store = holder.Store; store(${source});`,true],
        [`Action<XmlElement> store = holder.Store; store.Invoke(${source});`,true],
        [`Action<Holder,XmlElement> store = Set; store(holder, ${source});`,true],
        [`Action<XmlElement> store = holder.Store; store(${source}); store(${fresh});`,false],
        [`var other = new Holder(); Action<XmlElement> store = other.Store; store(${source});`,false],
        [`Action<XmlElement> store = holder.Store; var saved = holder; holder = new Holder { Value = ${fresh} }; store(${source});`,false],
        [`Action<XmlElement> store = holder.Store; var saved = holder; holder = new Holder { Value = ${fresh} }; store(${source}); var value = saved.Value;`,true,true],
        [`Action<XmlElement> store = holder.Store; store = Ignore; store(${source});`,false],
        [`Action<XmlElement> store = Ignore; store = holder.Store; store(${source});`,true],
        [`Action<XmlElement> store = holder.Store; store(${source}); if(DateTime.Now.Ticks > 0) store(${fresh});`,true],
        [`holder.Writer = holder.Store; holder.Writer(${source}); holder.Writer(${fresh});`,false],
        [`Action<XmlElement>[] writers = { holder.Store }; writers[0](${source}); writers[0](${fresh});`,false],
        [`Action<XmlElement>[] writers = { holder.Store }; writers[0] = Ignore; writers[0](${source});`,false],
        [`Action<XmlElement>[] writers = { Ignore }; writers[0] = holder.Store; writers[0](${source});`,true],
    ];
    const additionalCode='class Holder { public XmlElement Value; public Action<XmlElement> Writer; public void Store(XmlElement value) { Value = value; } } void Set(Holder target, XmlElement value) { target.Value = value; } void Ignore(XmlElement value) {}';
    const requests=cases.map(([code,,hasValue])=>({code:prefix+code+(hasValue?'':' var value = holder.Value;')+' value.InnerText = "x"; return null;',additionalCode}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.ok(result.references.every(ref=>!['write','readwrite'].includes(ref.access)),cases[i][0]);
        assert.equal(result.diagnostics.some(issue=>issue.code==='unresolved-value-source' && issue.offset===requests[i].code.indexOf('value.InnerText')),cases[i][1],cases[i][0]);
    }
});

test('stored tuple projections retain only the selected sibling and its captured value', async () => {
    const source='() => _context.XmlVariables["A"].Value';
    const fresh='() => new XmlDocument().CreateElement("Fresh")';
    const prefix=`Func<XmlElement>[] readers = { ${fresh} }; Func<XmlElement> source = ${source}; Func<XmlElement> unrelated = ${fresh}; `;
    const cases=[
        ['var pair = (source, 1); int count; (readers[0], count) = pair;',true],
        ['var pair = (unrelated, source); Func<XmlElement> ignored; (readers[0], ignored) = pair;',false],
        ['var pair = (source, unrelated); Func<XmlElement> ignored; (ignored, readers[0]) = pair;',false],
        ['var pair = (source, 1); source = unrelated; int count; (readers[0], count) = pair;',true],
        ['var pair = (unrelated, 1); unrelated = source; int count; (readers[0], count) = pair;',false],
        ['var pair = (source, 1); pair = (unrelated, 1); int count; (readers[0], count) = pair;',false],
        ['var pair = (unrelated, 1); pair = (source, 1); int count; (readers[0], count) = pair;',true],
        ['var inner = (source, 1); var pair = (inner, 2); int count, second; ((readers[0], count), second) = pair;',true],
    ];
    const requests=cases.map(([code])=>({code:prefix+code+' var value = readers[0](); value.InnerText = "x"; return null;',additionalCode:''}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result),[],cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]),cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [],cases[i][0]);
    }
});

test('conditional references overwrite only when all branches identify the same slot', async () => {
    const source='() => _context.XmlVariables["A"].Value';
    const fresh='() => new XmlDocument().CreateElement("Fresh")';
    const prefix=`Func<XmlElement>[] readers = { ${source}, ${fresh} }; bool choice = DateTime.Now.Ticks > 0; `;
    const cases=[
        [`ref var slot = ref (choice ? ref readers[0] : ref readers[0]); slot = ${fresh};`,false],
        [`var alias = readers; ref var slot = ref (choice ? ref readers[0] : ref alias[0]); slot = ${fresh};`,false],
        [`ref var slot = ref (choice ? ref readers[0] : ref readers[1]); slot = ${fresh};`,true],
        [`var other = new Func<XmlElement>[] { ${fresh} }; ref var slot = ref (choice ? ref readers[0] : ref other[0]); slot = ${fresh};`,true],
    ];
    const requests=cases.map(([code])=>({code:prefix+code+' var value = readers[0](); value.InnerText = "x"; return null;',additionalCode:''}));
    const results=await analyzeExpressions(requests);
    for (const [i,result] of results.entries()) {
        assert.deepEqual(effects(result),[],cases[i][0]);
        assert.deepEqual(result.diagnostics.map(issue=>[issue.code,issue.offset]),cases[i][1]
            ? [['unresolved-value-source',requests[i].code.indexOf('value.InnerText')]] : [],cases[i][0]);
    }
});
