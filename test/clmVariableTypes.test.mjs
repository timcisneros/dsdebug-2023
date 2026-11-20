import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { traceVariable } from '../src/utils/variableTrace.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-variable-types.json', import.meta.url), 'utf8'));
const secretFlags = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-secret-flags.json', import.meta.url), 'utf8'));
const declaration = (type, name, extra = {}) => {
    const item = structuredClone(fixture.types[type].declaration);
    Object.assign(item.value, { name, displayName: name, ...extra });
    return item;
};
const step = (id, activityName, fields = {}) => ({
    id, type: 'springcm.Step', name: { type: 'String', value: id }, activityName, ...fields,
});
const start = (declarations) => step('start', 'StartActivity', { definedVariables: { type: 'Variable', value: declarations } });
const ref = (type, value) => ({ type: 'Variable', value: { type, value } });

test('live fixture covers every creatable type and both internal value types', () => {
    assert.deepEqual([...fixture.creatableTypes].sort(), ['Actor', 'CustomXml', 'Date', 'Document', 'Folder', 'IdList', 'Iterator', 'Number', 'Text']);
    assert.deepEqual(Object.keys(fixture.types).sort(), [...fixture.creatableTypes, 'Content', 'System'].sort());
});

for (const [type, contract] of Object.entries(fixture.types)) {
    test(`CLM ${type}: configured references, every default schema path, merge tags, and literal lookups`, () => {
        const name = contract.declaration.value.name;
        const declarations = [contract.declaration];
        if (type === 'Iterator') declarations.push(fixture.types.Document.declaration);
        const data = { cells: [
            start(declarations),
            step('read', 'TaskActivity', Object.fromEntries(contract.references.map((sample, i) => [`input${i}`, {
                configured: sample.configured,
                plain: { type: 'String', value: sample.template },
                encoded: { type: 'String', value: sample.template.replaceAll('<', '&lt;').replaceAll('>', '&gt;') },
                expression: { type: 'Expression', value: { code: `return GetVariableValue(${JSON.stringify(sample.path)});` } },
            }]))),
            ...contract.references.map((sample, i) => step(`lookup-${i}`, 'LogActivity', {
                message: { type: 'Expression', value: { code: `return GetVariableValue(${JSON.stringify(sample.path)});` } },
            })),
        ] };
        const before = structuredClone(data);
        const index = buildVariableTraceIndex(data);
        const trace = traceVariable(index, name);
        assert.equal(trace.variable.type, type);
        assert.equal(trace.variable.serializedType, contract.declaration.type);
        assert.equal(trace.summary.references, contract.references.length * 5);
        assert.equal(trace.summary.reads, contract.references.length);
        assert.equal(trace.summary.writes, 0);
        assert.equal(trace.summary.unknown, contract.references.length * 4, 'A variable type or C# source cannot establish access for an unrecognized field.');
        assert.ok(trace.references.filter((ref) => ref.id.startsWith('lookup-')).every((ref) => ref.access === 'read'));
        assert.deepEqual([...new Set(trace.references.map((r) => r.value))], contract.references.map((r) => r.path));
        assert.deepEqual(index.diagnostics, []);
        assert.deepEqual(data, before, 'Tracing mutated a captured declaration.');
    });
}

test('all editable CLM types retain typed assignment targets, sources, and child-workflow collections', () => {
    const types = fixture.creatableTypes.filter((type) => type !== 'Iterator');
    const declarations = types.map((type) => fixture.types[type].declaration);
    const inputs = types.map((type) => fixture.types[type].references[0].configured);
    const data = { cells: [
        start(declarations),
        step('update', 'UpdateVariableActivity', { variableUpdates: { type: 'VariableUpdate', value: inputs.map((target) => ({
            variableToConfigure: target, variableValue: target,
        })) } }),
        step('child', 'WorkflowActivity', { variables: { type: 'Variable', value: inputs.map((input) => input.value) } }),
        step('parent', 'UpdateParentVariableActivity', { variableUpdates: { type: 'VariableUpdate', value: inputs.map((target) => ({
            variableToConfigure: { type: 'Definition', value: { variable: target } }, variableValue: target,
        })) } }),
    ] };
    const index = buildVariableTraceIndex(data);
    for (const d of declarations) {
        const trace = traceVariable(index, d.value.name);
        assert.deepEqual(trace.summary, { references: 4, reads: 3, writes: 1, steps: 3, unknown: 0 });
        assert.equal(trace.references.find((r) => r.access === 'write').assignment.kind, 'variable');
        assert.equal(trace.references.find((r) => r.id === 'child').access, 'read');
        assert.equal(trace.references.find((r) => r.id === 'parent').access, 'read');
    }
});

test('renamed incoming content and built-ins retain CLM roles without fabricating writes', () => {
    const index = buildVariableTraceIndex({ cells: [start([fixture.incoming, ...fixture.builtins])] });
    const incoming = traceVariable(index, 'RenamedIncoming');
    assert.equal(incoming.variable.origin, 'incoming');
    assert.equal(incoming.variable.type, 'Document');
    assert.equal(incoming.variable.valueEditable, true);
    assert.equal(incoming.summary.writes, 0);
    for (const name of ['Date', 'Time', 'Link', 'LastAbortEmail']) {
        const trace = traceVariable(index, name);
        assert.equal(trace.variable.origin, 'system');
        assert.equal(trace.variable.valueEditable, false);
    }
    assert.equal(traceVariable(index, 'SubmittedBy').variable.origin, 'built-in');
    assert.equal(traceVariable(index, 'SubmittedBy').variable.type, 'Actor');
    assert.equal(traceVariable(index, 'Comments').variable.origin, 'workflow');
    assert.equal(traceVariable(index, 'Comments').variable.valueEditable, true);
});

test('serialized types work without display metadata and unsupported selections get a field diagnostic', () => {
    const declarations = Object.values(fixture.types).map((c) => {
        const d = structuredClone(c.declaration);
        delete d.value.displayType;
        return d;
    });
    declarations.push({ type: 'FutureType', value: { name: 'FutureValue' } });
    const index = buildVariableTraceIndex({ cells: [start(declarations), step('read', 'TaskActivity', { input: ref('FutureType', 'FutureValue') })] });
    assert.equal(traceVariable(index, 'ExampleText').variable.type, 'Text');
    assert.equal(traceVariable(index, 'ExampleActor').variable.type, 'Actor');
    assert.equal(traceVariable(index, 'ExampleDocument').variable.type, 'XML');
    assert.equal(traceVariable(index, 'ExampleIterator').variable.type, 'Iterator');
    const futureTrace = traceVariable(index, 'FutureValue');
    assert.equal(futureTrace.variable.type, 'FutureType');
    assert.equal(futureTrace.summary.references, 0);
    const diagnostics = index.diagnostics.map(({ code, path }) => ({ code, path }));
    assert.deepEqual(
        diagnostics.filter(({ code }) => code === 'unknown-variable-type'),
        [{ code: 'unknown-variable-type', path: `definedVariables.value.${declarations.length - 1}.value.name` }]
    );
    assert.deepEqual(
        diagnostics.filter(({ code }) => code === 'unsupported-reference'),
        [{ code: 'unsupported-reference', path: 'input.value.value' }]
    );
});

test('iterator bindings link nested sources, preserve exact paths, and do not invent write-through effects', () => {
    const data = { cells: [
        start([
            declaration('Document', 'Documents'),
            declaration('Iterator', 'Outer', { path: 'Documents.Documents.Document' }),
            declaration('Iterator', 'Inner', { path: 'Outer.Fields.Field' }),
        ]),
        step('loop', 'XPathForEachLoopActivity', { xmlIterator: ref('Iterator', 'Outer') }),
        step('read', 'TaskActivity', { input: ref('Iterator', 'Inner.!Id') }),
    ] };
    const index = buildVariableTraceIndex(data);
    const document = traceVariable(index, 'Documents');
    assert.deepEqual(document.variable.usedByIterators, ['Outer']);
    assert.deepEqual(document.summary, { references: 1, steps: 1, reads: 0, writes: 0, unknown: 1 });
    assert.equal(document.references[0].source, 'iterator-source');
    assert.equal(document.references[0].value, 'Documents.Documents.Document');
    assert.equal(document.references[0].path, 'definedVariables.value.1.value.path');
    assert.equal(document.references[0].id, 'start');
    assert.equal(traceVariable(index, 'Documents', { path: 'Documents.Documents.Document.Name' }).summary.references, 1);
    const outer = traceVariable(index, 'Outer');
    assert.deepEqual(outer.variable.iteratorSource, { path: 'Documents.Documents.Document', variable: 'Documents', declared: true });
    assert.deepEqual(outer.variable.usedByIterators, ['Inner']);
    assert.equal(outer.summary.writes, 0);
    assert.equal(traceVariable(index, 'Inner').summary.writes, 0);
    assert.deepEqual(index.diagnostics, []);
});

test('missing iterator sources and cycles terminate with actionable notes', () => {
    const index = buildVariableTraceIndex({ cells: [start([
        declaration('Iterator', 'Empty', { path: '' }),
        declaration('Iterator', 'Missing', { path: 'Absent.Root.Row' }),
        declaration('Iterator', 'A', { path: 'B.Row' }),
        declaration('Iterator', 'B', { path: 'A.Row' }),
    ])] });
    assert.deepEqual(index.diagnostics.map((d) => d.code).sort(), ['iterator-cycle', 'missing-iterator-source', 'undeclared-iterator-source']);
    assert.equal(traceVariable(index, 'Absent').variable.declared, false);
    assert.equal(traceVariable(index, 'Absent').references[0].viaIterator, 'Missing');
    assert.equal(traceVariable(index, 'Empty').variable.iteratorSource.variable, null);
    assert.deepEqual(traceVariable(index, 'Empty').diagnostics.map((issue) => issue.code), ['missing-iterator-source']);
    for (const name of ['A', 'B']) assert.deepEqual(traceVariable(index, name).diagnostics.map((issue) => issue.code), ['iterator-cycle']);
    assert.deepEqual(traceVariable(index, 'Absent').diagnostics.map((issue) => issue.code), ['undeclared-iterator-source']);
    assert.equal(index.references.length, 3);
});

test('redaction follows each stored flag without spreading through iterator bindings or copies', () => {
    const data = { cells: [
        start([
            declaration('CustomXml', 'SecretXml', { isSecret: true }),
            declaration('Iterator', 'Row', { path: 'SecretXml.Root.Row' }),
            declaration('Iterator', 'Child', { path: 'Row.Child' }),
            declaration('Iterator', 'A', { path: 'B.Row', isSecret: true }),
            declaration('Iterator', 'B', { path: 'A.Row' }),
            declaration('CustomXml', 'Copy'),
        ]),
        step('write', 'LogActivity', { message: { type: 'Expression', value: { code: '_context.XmlVariables["Child"].ValueString = "sample"; return null;' } } }),
        step('copy', 'UpdateVariableActivity', { variableUpdates: { type: 'VariableUpdate', value: [{
            variableToConfigure: ref('Xml', 'Copy'), variableValue: ref('Xml', 'SecretXml'),
        }] } }),
    ] };
    const before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    const trace = traceVariable(index, 'Child');
    for (const name of ['SecretXml', 'A']) assert.equal(traceVariable(index, name).variable.secret, true);
    for (const name of ['Row', 'Child', 'B', 'Copy']) assert.equal(traceVariable(index, name).variable.secret, false);
    assert.equal(trace.references[0].assignment, undefined);
    assert.equal(trace.references[0].operation, 'assignment');
    assert.equal(trace.references[0].access, 'unknown');
    assert.equal(traceVariable(index, 'Copy').references[0].assignment.kind, 'variable');
    assert.deepEqual(traceVariable(index, 'SecretXml').variable.usedByIterators, ['Row']);
    assert.deepEqual(traceVariable(index, 'Row').variable.usedByIterators, ['Child']);
    assert.deepEqual(index.diagnostics.map((issue) => issue.code), ['iterator-cycle']);
    assert.ok(index.variables.every((variable) => !Object.hasOwn(variable, 'secretInherited')));
    assert.deepEqual(data, before);
});

test('explicit secret flags follow the live observations for every creatable CLM type', () => {
    assert.deepEqual(secretFlags.types.map(({ type }) => type).sort(), [...fixture.creatableTypes].sort());
    for (const { type } of secretFlags.types) {
        for (const isSecret of [secretFlags.flaggedResult.isSecret, secretFlags.unflaggedResult.isSecret]) {
            const d = declaration(type, 'Target', { isSecret, ...(type === 'Iterator' ? { path: 'Source.Documents.Document' } : {}) });
            const index = buildVariableTraceIndex({ cells: [
                start([d, declaration('Document', 'Source')]),
                // CLM configures iterators as loop bindings, not Update Variable targets.
                type === 'Iterator'
                    ? step('loop', 'XPathForEachLoopActivity', { xmlIterator: ref('Iterator', 'Target') })
                    : step('write', 'UpdateVariableActivity', { variableUpdates: { type: 'VariableUpdate', value: [{
                        variableToConfigure: ref(d.type, 'Target'),
                        variableValue: { type: 'Expression', value: { code: 'return null;' } },
                    }] } }),
            ] });
            const trace = traceVariable(index, 'Target');
            assert.equal(trace.variable.secret, isSecret, type);
            assert.equal(trace.references[0].assignment?.kind,
                type === 'Iterator' ? undefined : isSecret ? 'redacted' : 'expression', type);
        }
    }
});

test('unexpected typed-reference shapes produce a note instead of disappearing silently', () => {
    const index = buildVariableTraceIndex({ cells: [step('bad', 'TaskActivity', { input: {
        type: 'Variable', value: [{ type: 'Xml', unexpected: 'Payload' }, 5, null, { type: 'Xml', value: null }],
    } })] });
    assert.equal(index.diagnostics.filter((d) => d.code === 'unsupported-reference').length, 2);
    assert.equal(index.references.length, 0);
});

test('invalid and prototype-named type metadata remains safe to display and export', () => {
    const index = buildVariableTraceIndex({ cells: [start([
        { type: 'constructor', value: { name: 'A' } },
        { type: 'String', value: { name: 'B', displayType: { unexpected: true } } },
        { type: {}, value: { name: 'C' } },
    ])] });
    assert.equal(traceVariable(index, 'A').variable.type, 'constructor');
    assert.equal(traceVariable(index, 'B').variable.type, 'Text');
    assert.equal(traceVariable(index, 'C').variable.type, 'Unknown');
    assert.equal(index.diagnostics.filter((d) => d.code === 'unknown-variable-type').length, 2);
    assert.doesNotThrow(() => JSON.stringify(index));
});
