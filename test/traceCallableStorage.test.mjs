import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeExpressions } from '../src/server/traceExpressions.js';

const source = '() => _context.XmlVariables["A"].Value';
const fresh = '() => new XmlDocument().CreateElement("Fresh")';
const payload = '_context.XmlVariables["A"].Value';
const xml = 'new XmlDocument().CreateElement("Fresh")';
const verify = async (cases, additionalCode = '', prefix = '') => {
    const requests = cases.map(([code]) => ({ code: prefix + code + ' value.InnerText = "x"; return null;', additionalCode }));
    const results = await analyzeExpressions(requests);
    for (const [i, result] of results.entries()) {
        assert.ok(result.references.every(ref => !['write', 'readwrite'].includes(ref.access)), cases[i][0]);
        const tail = requests[i].code.indexOf('value.InnerText');
        const recorded = result.diagnostics.some(issue => issue.code === 'unresolved-value-source' && issue.offset === tail) ||
            result.references.some(ref => ref.operation === 'mutation' && ref.offset === tail);
        assert.equal(recorded, cases[i][1], cases[i][0]);
    }
};

test('deconstructed delegates retain the selected tuple member and later replacements', async () => {
    await verify([
        ['var pair = (source, 1); var (reader, count) = pair; var value = reader();', true],
        ['var pair = (fresh, source); var (reader, ignored) = pair; var value = reader();', false],
        ['var pair = ((source, 1), 2); var ((reader, count), second) = pair; var value = reader();', true],
        ['var pair = (read: source, count: 1); var (reader, count) = pair; reader = fresh; var value = reader();', false],
        ['var pair = (source, 1); var (reader, count) = pair; var saved = reader; reader = fresh; var value = saved();', true],
        ['Func<XmlElement> reader; int count; (reader, count) = Pair(source); var value = reader();', true],
        ['Func<XmlElement> reader; int count; (reader, count) = Pair(fresh); var value = reader();', false],
        ['var pair = (fresh, 1); pair.Item1 = source; var (reader, count) = pair; var value = reader();', true],
    ], '(Func<XmlElement>, int) Pair(Func<XmlElement> reader) => (reader, 1);', `Func<XmlElement> source = ${source}, fresh = ${fresh}; `);
});

test('tuple-returning helpers and alternatives preserve sibling selection and copies', async () => {
    await verify([
        ['int count; (readers[0], count) = choice ? (source, 1) : (fresh, 2); var value = readers[0]();', true],
        ['Func<XmlElement> ignored; (readers[0], ignored) = choice ? (fresh, source) : (fresh, fresh); var value = readers[0]();', false],
        ['int count; (readers[0], count) = Pair(source); var value = readers[0]();', true],
        ['int count; (readers[0], count) = Pair(fresh); var value = readers[0]();', false],
        ['int count; (readers[0], count) = Branches(source, choice); var value = readers[0]();', true],
        ['int count; (readers[0], count) = Branches(fresh, choice); var value = readers[0]();', false],
        ['int count, second; ((readers[0], count), second) = Nested(source); var value = readers[0]();', true],
        ['int count; (readers[0], count) = Same(Pair(source)); var value = readers[0]();', true],
        ['var original = (source, 1); var pair = Same(original); original = (fresh, 1); int count; (readers[0], count) = pair; var value = readers[0]();', true],
        ['var original = (fresh, 1); var pair = Same(original); original = (source, 1); int count; (readers[0], count) = pair; var value = readers[0]();', false],
    ], '(Func<XmlElement>, int) Pair(Func<XmlElement> reader) => (reader, 1); ((Func<XmlElement>, int), int) Nested(Func<XmlElement> reader) => ((reader, 1), 2); (Func<XmlElement>, int) Same((Func<XmlElement>, int) pair) => pair; (Func<XmlElement>, int) Branches(Func<XmlElement> reader, bool choice) { if (choice) return (reader, 1); return (() => new XmlDocument().CreateElement("Fresh"), 2); }',
    `Func<XmlElement> source = ${source}, fresh = ${fresh}; Func<XmlElement>[] readers = { fresh }; bool choice = DateTime.Now.Ticks > 0; `);
});

test('unused lambdas do not contribute effects while invoked and escaped callbacks remain visible', async () => {
    await verify([
        ['Action<XmlElement> write = ignored => holder.Value = input; var value = holder.Value;', false],
        ['Action<XmlElement> write = x => holder.Value = x; write(input); var value = holder.Value;', true],
        ['Action<XmlElement> write = ignored => holder.Value = input; var copy = write; var value = holder.Value;', false],
        ['Action<XmlElement> write = x => holder.Value = x; var copy = write; copy(input); var value = holder.Value;', true],
        ['Action<XmlElement> write = x => holder.Value = x; Invoke(write, input); var value = holder.Value;', true],
        ['Action<XmlElement> write = new Action<XmlElement>(ignored => holder.Value = input); var value = holder.Value;', false],
        ['Action<XmlElement> write = new Action<XmlElement>(holder.Store); write(input); var value = holder.Value;', true],
        ['Action<XmlElement> write = new Action<XmlElement>(holder.Store); var value = holder.Value;', false],
    ], 'class Holder { public XmlElement Value; public void Store(XmlElement value) { Value = value; } } void Invoke(Action<XmlElement> action, XmlElement input) { action(input); }',
    `var holder = new Holder { Value = ${xml} }; var input = ${payload}; `);
});

test('lambda captures are evaluated at each invocation while method-group receivers retain their creation time', async () => {
    await verify([
        [`Action<XmlElement> write = x => holder.Value = x; holder = new Holder { Value = ${xml} }; write(input); var value = saved.Value;`, false],
        [`Action<XmlElement> write = x => holder.Value = x; holder = new Holder { Value = ${xml} }; write(input); var value = holder.Value;`, true],
        [`Action<XmlElement> write = x => holder.Store(x); holder = new Holder { Value = ${xml} }; write(input); var value = saved.Value;`, false],
        [`Action<XmlElement> write = x => holder.Store(x); holder = new Holder { Value = ${xml} }; write(input); var value = holder.Value;`, true],
        [`Action<XmlElement> write = x => holder.Value = x; write(input); holder = new Holder { Value = ${xml} }; var value = saved.Value;`, true],
        [`Action<XmlElement> write = holder.Store; holder = new Holder { Value = ${xml} }; write(input); var value = saved.Value;`, true],
        [`Action<XmlElement> write = holder.Store; holder = new Holder { Value = ${xml} }; write(input); var value = holder.Value;`, false],
        [`Action<XmlElement> write = x => holder.Value = x; write(input); holder = new Holder { Value = ${xml} }; write(${xml}); var value = saved.Value;`, true],
    ], 'class Holder { public XmlElement Value; public void Store(XmlElement value) { Value = value; } }',
    `var holder = new Holder { Value = ${xml} }; var saved = holder; var input = ${payload}; `);
});

test('callback reachability follows actual uses through helpers and nested functions', async () => {
    await verify([
        ['Action<XmlElement> outer = x => write(x); var value = holder.Value;', false],
        ['Action<XmlElement> outer = x => write(x); outer(input); var value = holder.Value;', true],
        ['void Later() { write(input); } var value = holder.Value;', false],
        ['void Later() { write(input); } Later(); var value = holder.Value;', true],
        ['Ignore(write); var value = holder.Value;', false],
        ['ForwardIgnore(write); var value = holder.Value;', false],
        ['Invoke(write, input); var value = holder.Value;', true],
        ['ForwardInvoke(write, input); var value = holder.Value;', true],
        ['Action<XmlElement> outer = null; Action<XmlElement> other = x => outer(x); outer = x => { write(x); other(x); }; var value = holder.Value;', false],
        ['Action<XmlElement> outer = x => write(x); Ignore(outer); var value = holder.Value;', false],
        ['Action<XmlElement> outer = x => write(x); Invoke(outer, input); var value = holder.Value;', true],
    ], 'class Holder { public XmlElement Value; } void Ignore(Action<XmlElement> callback) {} void ForwardIgnore(Action<XmlElement> callback) { Ignore(callback); } void Invoke(Action<XmlElement> callback, XmlElement input) { callback(input); } void ForwardInvoke(Action<XmlElement> callback, XmlElement input) { Invoke(callback, input); }',
    `var holder = new Holder { Value = ${xml} }; var input = ${payload}; Action<XmlElement> write = ignored => holder.Value = input; `);
});

test('captured callback replacements use invocation order and retain saved copies', async () => {
    await verify([
        ['Action<XmlElement> outer = x => write(x); write = x => {}; outer(input); var value = holder.Value;', false],
        ['Action<XmlElement> outer = x => write(x); outer(input); var value = holder.Value;', true],
        ['Action<XmlElement> outer = x => write(x); outer(input); write = x => {}; var value = holder.Value;', true],
        ['var saved = write; Action<XmlElement> outer = x => saved(x); write = x => {}; outer(input); var value = holder.Value;', true],
        ['void Later() { write(input); } write = x => {}; Later(); var value = holder.Value;', false],
        ['void Later() { write(input); } Later(); write = x => {}; var value = holder.Value;', true],
    ], 'class Holder { public XmlElement Value; }',
    `var holder = new Holder { Value = ${xml} }; var input = ${payload}; Action<XmlElement> write = ignored => holder.Value = input; `);
});

test('returned callback effects follow each closure instance and whether its result is used', async () => {
    await verify([
        ['var outer = Wrap(write); write = x => {}; outer(input); var value = holder.Value;', true],
        ['var outer = Wrap(Wrap(write)); outer(input); var value = holder.Value;', true],
        ['var ignored = Wrap(write); var outer = Wrap(Wrap(x => {})); outer(input); var value = holder.Value;', false],
        ['var pair = Pair(write); pair.Item1(input); var value = holder.Value;', true],
        ['var pair = Pair(Pair(write).Item1); pair.Item1(input); var value = holder.Value;', true],
        ['var ignored = Pair(write); var pair = Pair(Pair(x => {}).Item1); pair.Item1(input); var value = holder.Value;', false],
        ['var pair = Pair(write); var (outer, count) = pair; outer(input); var value = holder.Value;', true],
        ['var ignored = Wrap(write); var value = holder.Value;', false],
        ['var ignored = Pair(write); var value = holder.Value;', false],
    ], 'class Holder { public XmlElement Value; } Action<XmlElement> Wrap(Action<XmlElement> callback) => x => callback(x); (Action<XmlElement>, int) Pair(Action<XmlElement> callback) => (x => callback(x), 1);',
    `var holder = new Holder { Value = ${xml} }; var input = ${payload}; Action<XmlElement> write = ignored => holder.Value = input; `);
});

test('callback results survive local, conditional and array returns without executing unused results', async () => {
    await verify([
        ['var outer = LocalWrap(write); outer(input); var value = holder.Value;', true],
        ['var outer = LocalWrap(write); var value = holder.Value;', false],
        ['var unused = LocalWrap(write); var outer = LocalWrap(x => {}); outer(input); var value = holder.Value;', false],
        ['var outer = BranchWrap(write, true); outer(input); var value = holder.Value;', true],
        ['var outer = BranchWrap(write, true); var value = holder.Value;', false],
        ['var outer = Lift(write); outer()(input); var value = holder.Value;', true],
        ['var outer = Lift(write); var value = holder.Value;', false],
        ['var outer = Lift(write); outer(); var value = holder.Value;', false],
        ['var outer = ArrayWrap(write); outer(input); var value = holder.Value;', true],
        ['var outer = ArrayWrap(write); var value = holder.Value;', false],
        ['var unused = ArrayWrap(write); var outer = ArrayWrap(x => {}); outer(input); var value = holder.Value;', false],
    ], 'class Holder { public XmlElement Value; } Action<XmlElement> LocalWrap(Action<XmlElement> callback) { Action<XmlElement> result = x => callback(x); return result; } Action<XmlElement> BranchWrap(Action<XmlElement> callback, bool select) { if (select) return x => callback(x); return x => {}; } Func<Action<XmlElement>> Lift(Action<XmlElement> callback) => () => callback; Action<XmlElement> ArrayWrap(Action<XmlElement> callback) { Action<XmlElement>[] callbacks = { x => callback(x) }; return callbacks[0]; }',
    `var holder = new Holder { Value = ${xml} }; var input = ${payload}; Action<XmlElement> write = ignored => holder.Value = input; `);
});

test('callback array replacements retain saved and opaque uses', async () => {
    await verify([
        ['Action<XmlElement>[] callbacks = { write }; callbacks[0](input); var value = holder.Value;', true],
        ['Action<XmlElement>[] callbacks = { write }; callbacks[0] = x => {}; callbacks[0](input); var value = holder.Value;', false],
        ['Action<XmlElement>[] callbacks = { write }; var saved = callbacks[0]; callbacks[0] = x => {}; saved(input); var value = holder.Value;', true],
        ['Action<XmlElement>[] callbacks = { write }; callbacks[0].DynamicInvoke(input); var value = holder.Value;', true],
        ...['callbacks[0].Invoke(input);', 'callbacks[0]?.Invoke(input);', '((Action<XmlElement>)callbacks[0])(input);',
            'var saved = callbacks[0]; saved(input);', 'var saved = callbacks; saved[0](input);', 'Invoke(callbacks[0], input);']
            .flatMap(invoke => [false, true].map(replaced => [
                `Action<XmlElement>[] callbacks = { write }; ${replaced ? 'callbacks[0] = x => {};' : ''} ${invoke} var value = holder.Value;`, !replaced,
            ])),
    ], 'class Holder { public XmlElement Value; } void Invoke(Action<XmlElement> callback, XmlElement input) { callback(input); }',
    `var holder = new Holder { Value = ${xml} }; var input = ${payload}; Action<XmlElement> write = ignored => holder.Value = input; `);
});

test('void callback invocations do not invent a result source while retaining their inputs', async () => {
    const cases = [
        'Action<XmlElement> callback = x => {}; callback?.Invoke(input);',
        'Action<XmlElement>[] callbacks = { x => {} }; callbacks[0]?.Invoke(input);',
        'Action<XmlElement>[] callbacks = { x => x.InnerText = "changed" }; callbacks[0]?.Invoke(input);',
        'Action<XmlElement> callback = Pass; callback?.Invoke(input);',
    ];
    const results = await analyzeExpressions(cases.map(code => ({
        code: `var input = ${payload}; ${code} return null;`, additionalCode: 'void Pass(XmlElement value) {}',
    })));
    for (const [i, result] of results.entries()) {
        assert.deepEqual(result.diagnostics, [], cases[i]);
        assert.deepEqual(result.references.map(ref => [ref.value, ref.access, ref.operation]),
            [['A', 'read', undefined], ['A', 'unknown', 'argument']], cases[i]);
    }
});

test('delegate inspection and uncalled method groups do not import body effects', async () => {
    await verify([
        ['var same = Object.ReferenceEquals(write, write); var value = holder.Value;', false],
        ['var count = write.GetInvocationList().Length; var value = holder.Value;', false],
        ['var target = write.Target; var value = holder.Value;', false],
        ['var method = write.Method; var value = holder.Value;', false],
        ['var list = write.GetInvocationList(); list[0].DynamicInvoke(input); var value = holder.Value;', true],
        ['var method = write.Method; method.Invoke(write.Target, new object[] {input}); var value = holder.Value;', true],
        ['write(input); var value = holder.Value;', true],
        ['var value = holder.Value;', false],
    ], 'class Holder { public XmlElement Value; public XmlElement Source; public void Store(XmlElement ignored) { Value = Source; } }',
    `var holder = new Holder { Value = ${xml}, Source = ${payload} }; var input = holder.Source; Action<XmlElement> write = holder.Store; `);
});

test('tuple-returned closures keep the arguments of the particular factory invocation', async () => {
    await verify([
        ['int count; (readers[0], count) = Pair(source); var value = readers[0]();', true],
        ['int count; (readers[0], count) = Pair(fresh); var value = readers[0]();', false],
        ['var ignored = Pair(source); int count; (readers[0], count) = Pair(fresh); var value = readers[0]();', false],
        ['var ignored = Pair(fresh); int count; (readers[0], count) = Pair(source); var value = readers[0]();', true],
        ['int count, second; ((readers[0], count), second) = Nested(source); var value = readers[0]();', true],
        ['int count, second; ((readers[0], count), second) = Nested(fresh); var value = readers[0]();', false],
        ['var (reader, count) = Pair(source); var value = reader();', true],
        ['var (reader, count) = Pair(fresh); var value = reader();', false],
    ], '(Func<XmlElement>, int) Pair(Func<XmlElement> reader) => (() => reader(), 1); ((Func<XmlElement>, int), int) Nested(Func<XmlElement> reader) => (Pair(reader), 2);',
    `Func<XmlElement> source = ${source}, fresh = ${fresh}; Func<XmlElement>[] readers = { fresh }; `);
});

test('callback replacements preserve earlier copies and follow returned values through callers', async () => {
    await verify([
        ['Replace(write, input); var value=holder.Value;', false],
        ['CopyThenReplace(write, input); var value=holder.Value;', true],
        ['Same(write); var value=holder.Value;', false],
        ['Same(write)(input); var value=holder.Value;', true],
        ['Forward(write); var value=holder.Value;', false],
        ['Forward(write)(input); var value=holder.Value;', true],
        ['var returned=Forward(write); var value=holder.Value;', false],
        ['var returned=Forward(write); returned(input); var value=holder.Value;', true],
        ['write=x=>{}; write(input); var value=holder.Value;', false],
        ['write(input); write=x=>{}; var value=holder.Value;', true],
        ['var saved=write; write=x=>{}; saved(input); var value=holder.Value;', true],
        ['var saved=write; saved=x=>{}; saved(input); var value=holder.Value;', false],
        ['Fresh(write)(input); var value=holder.Value;', false],
    ], 'class Holder {public XmlElement Value;} void Replace(Action<XmlElement> callback,XmlElement input) {callback=x=>{};callback(input);} void CopyThenReplace(Action<XmlElement> callback,XmlElement input) {var saved=callback;callback=x=>{};saved(input);} Action<XmlElement> Same(Action<XmlElement> callback)=>callback; Action<XmlElement> Forward(Action<XmlElement> callback)=>Same(callback); Action<XmlElement> Fresh(Action<XmlElement> callback)=>x=>{};',
    `var holder=new Holder {Value=${xml}};var input=${payload};Action<XmlElement> write=ignored=>holder.Value=input;`);
});

test('tuple field access and deconstruction share closure bindings without borrowing sibling sources', async () => {
    await verify([
        ['var pair=Pair(source);var value=pair.Item1();', true],
        ['var pair=Pair(Pair(source).Item1);var value=pair.Item1();', true],
        ['var ignored=Pair(source);var pair=Pair(Pair(fresh).Item1);var value=pair.Item1();', false],
        ['var original=Pair(source);var pair=Pair(original.Item1);var value=pair.Item1();', true],
        ['var pair=Pair(fresh);var value=pair.Item1();', false],
        ['var ignored=Pair(source);var pair=Pair(fresh);var value=pair.Item1();', false],
        ['var pair=Pair(source);var saved=pair;pair=Pair(fresh);var value=saved.Item1();', true],
        ['var pair=Pair(fresh);var saved=pair;pair=Pair(source);var value=saved.Item1();', false],
        ['var pair=Pair(source);pair=Pair(fresh);var value=pair.Item1();', false],
        ['var pair=(fresh,source);var value=pair.Item1();', false],
        ['var pair=(fresh,source);var value=pair.Item2();', true],
        ['var holder=new Readers();int count;(holder.Read,count)=Pair(source);var value=holder.Read();', true],
        ['var ignored=Pair(source);var holder=new Readers();int count;(holder.Read,count)=Pair(fresh);var value=holder.Read();', false],
    ], '(Func<XmlElement>,int) Pair(Func<XmlElement> reader)=>(()=>reader(),1); class Readers {public Func<XmlElement> Read;}',
    `Func<XmlElement> source=${source},fresh=${fresh};`);
});
