import { getTraceFieldContracts } from '../src/utils/clmTraceContracts.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { traceVariable, projectVariableTrace } from '../src/utils/variableTrace.js';
import { buildVariableTraceIndex, findExpressionReferences } from './traceAnalyzerHarness.mjs';
import { findTemplateReferences } from '../src/utils/templateReferences.js';

const clm = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-tracer-contracts.json', import.meta.url), 'utf8'));
const clmPaths = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-reference-paths.json', import.meta.url), 'utf8'));
const clmRuntime = JSON.parse(fs.readFileSync(new URL('./fixtures/clm-reference-runtime.json', import.meta.url), 'utf8'));

const variable = (name, extra = {}) => ({ type: 'String', value: { name, displayType: 'Text', ...extra } });
const ref = (value) => ({ type: 'Variable', value: { type: 'String', value } });
const expr = (code, additionalCode = '') => ({ type: 'Expression', value: { code, additionalCode } });
const step = (id, fields = {}, activityName = 'TaskActivity') => ({
    id, type: 'springcm.Step', name: { value: id }, activityName, ...fields,
});
const start = (variables) => step('start', { definedVariables: { type: 'Variable', value: variables.map((name) => variable(name)) } }, 'StartActivity');
const link = (source, target, id = `${source}-${target}`) => ({ type: 'springcm.Link', id, source: { id: source }, target: { id: target } });

test('indexes exact typed names and child paths without literal, schema, or metadata matches', () => {
    const data = { cells: [
        start(['Contract', 'Contract_1', 'Contractor', 'Price+Tax', '__proto__', 'Unused']),
        step('read', {
            name: ref('Contract'), stepDescription: ref('Contract'),
            input: ref('Contract.Document.!Id'),
            other: ref('Contract_1'), another: ref('Contractor'),
            special: ref('Price+Tax'), prototype: ref('__proto__'),
            literal: { type: 'String', value: 'Contract' },
        }),
    ] };
    const before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    assert.deepEqual(data, before);
    assert.equal(traceVariable(index, 'Contract').references.length, 1);
    assert.equal(traceVariable(index, 'Contract').references[0].path, 'input.value.value');
    for (const name of ['Contract_1', 'Contractor', 'Price+Tax', '__proto__']) assert.equal(traceVariable(index, name).references.length, 1);
    assert.equal(traceVariable(index, 'Unused').summary.references, 0);
    assert.equal(traceVariable(index, 'Missing'), null);
});

test('classifies assignments, output fields, multiple document inputs, and both sides of an update', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A', 'B', 'Docs']),
        step('update', { variableUpdates: { value: [
            { variableToConfigure: ref('A'), variableValue: ref('B') },
            { variableToConfigure: ref('A'), variableValue: expr('return GetVariableValue("A");') },
        ] } }, 'UpdateVariableActivity'),
        step('copy', { outputDocuments: ref('Docs'), sourceDocument: { value: [ref('Docs'), ref('A')] } }, 'CopyMoveDocumentActivity'),
        step('http', { responseVariable: ref('B'), requestContent: ref('Variable.A') }, 'HttpClientActivity'),
    ] });
    assert.deepEqual(traceVariable(index, 'A').summary, { references: 5, steps: 3, reads: 3, writes: 2, unknown: 0 });
    assert.equal(traceVariable(index, 'A').steps[0].access, 'readwrite');
    assert.equal(traceVariable(index, 'Docs').steps[0].access, 'readwrite');
    assert.equal(traceVariable(index, 'B', { access: 'write' }).references[0].source, 'variable');
    assert.equal(traceVariable(index, 'B', { access: 'read' }).references[0].id, 'update');
});

test('includes Start inputs and decision nodes, excluding declarations, containers, and parent targets', () => {
    const initial = start(['A']);
    initial.sendNotification = { type: 'Bool', value: true };
    initial.notifiers = { value: [ref('A')] };
    const index = buildVariableTraceIndex({ cells: [
        initial,
        { ...step('decision', { decisions: { value: { decisions: [{ condition: { conditions: [{ leftOperand: ref('A') }] } }] } } }, 'DecisionActivity'), type: 'springcm.Diamond' },
        { ...step('container', { field: ref('A') }), type: 'springcm.Group' },
        step('parent', { variableUpdates: { value: [{
            variableToConfigure: { type: 'Definition', value: { name: 'Parent', variable: ref('A') } },
            variableValue: ref('A'),
        }] } }, 'UpdateParentVariableActivity'),
    ] });
    assert.deepEqual(traceVariable(index, 'A').summary, { references: 3, steps: 3, reads: 3, writes: 0, unknown: 0 });
    assert.deepEqual(index.diagnostics, []);
    assert.deepEqual(traceVariable(index, 'A').references.find((ref) => ref.id === 'parent').parentTarget,
        { variable: 'A', workflow: 'Parent' });
});

test('loop bindings remain unresolved, while envelope-id mode is a read', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A']),
        step('loop', { loopVariable: ref('A') }, 'ForLoopActivity'),
        step('iterator', { xmlIterator: ref('A') }, 'XPathForEachLoopActivity'),
        step('wait', { waitType: { type: 'String', value: 'envelopeId' }, envelopeId: ref('A') }, 'WaitForSignatureActivity'),
    ] });
    assert.deepEqual(traceVariable(index, 'A').summary, { references: 3, steps: 3, reads: 1, writes: 0, unknown: 2 });
    assert.equal(traceVariable(index, 'A', { access: 'write' }).summary.steps, 0);
});

test('parent assignment context follows its local inputs without adding parent targets or repeated notes', () => {
    const index = buildVariableTraceIndex({ cells: [start(['A']), step('parent', { variableUpdates: { value: [
        ref('A'), { type: 'String', value: '<%#Variable.A%>' }, expr('return GetVariableValue("A");'),
        { type: 'String', value: 'literal' },
    ].map((variableValue) => ({
        variableToConfigure: { type: 'Definition', value: { name: 'Parent', variable: { type: 'String', value: 'Destination' } } },
        variableValue,
    })) } }, 'UpdateParentVariableActivity')] });
    assert.deepEqual(index.diagnostics, []);
    assert.deepEqual(index.variables.map((variable) => variable.name), ['A']);
    assert.equal(index.references.length, 3);
    assert.ok(index.references.every((ref) => ref.access === 'read' && ref.parentTarget.variable === 'Destination'));
    assert.deepEqual(index.references.map((ref) => ref.source), ['variable', 'template', 'expression']);
});

test('unrecognized configured fields stay visible without fabricated reads, writes, or assignments', () => {
    const data = { cells: [
        start(['A']),
        step('custom', { outputDocuments: ref('A'), variableUpdates: { value: [{ variableToConfigure: ref('A') }] } }, 'CustomActivity'),
        step('known', { futureField: { value: [ref('A.Child')] } }, 'FindDocumentActivity'),
        link('custom', 'known'),
    ] };
    const before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    const trace = traceVariable(index, 'A');
    assert.deepEqual(trace.summary, { references: 3, steps: 2, reads: 0, writes: 0, unknown: 3 });
    assert.deepEqual(index.variables[0].summary, trace.summary);
    assert.ok(trace.references.every((ref) => ref.access === 'unknown' && !Object.hasOwn(ref, 'assignment')));
    assert.ok(trace.steps.every((step) => step.access === 'unknown' && step.hasUnknownAccess));
    for (const access of ['read', 'write']) assert.equal(traceVariable(index, 'A', { access }).summary.references, 0);
    assert.equal(traceVariable(index, 'A', { access: 'unknown', path: 'A.Child' }).summary.references, 3);
    assert.deepEqual(trace.routes.edgeIds, ['custom-known']);
    const projection = projectVariableTrace([{ id: 'custom', selected: true }], [], trace);
    assert.match(projection.nodes[0].className, /variable-trace-unknown/);
    assert.equal(projection.nodes[0].selected, true);
    assert.deepEqual(data, before);
});

test('mixed access retains known directions and unknown counts without leaking into access filters', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A']),
        step('copy', { sourceDocument: ref('A'), outputDocuments: ref('A'), futureField: ref('A') }, 'CopyMoveDocumentActivity'),
        step('loop', { loopVariable: ref('A'), futureField: ref('A') }, 'ForLoopActivity'),
    ] });
    const trace = traceVariable(index, 'A');
    assert.deepEqual(trace.summary, { references: 5, steps: 2, reads: 1, writes: 1, unknown: 3 });
    assert.deepEqual(trace.steps.map((step) => step.access), ['readwrite', 'unknown']);
    assert.ok(trace.steps.every((step) => step.hasUnknownAccess));
    for (const access of ['read', 'write']) {
        const filtered = traceVariable(index, 'A', { access });
        assert.equal(filtered.summary.references, 1);
        assert.equal(filtered.summary.unknown, 0);
        assert.ok(filtered.steps.every((step) => !step.hasUnknownAccess));
    }
    const unknown = traceVariable(index, 'A', { access: 'unknown' });
    assert.deepEqual(unknown.summary, { references: 3, steps: 2, reads: 0, writes: 0, unknown: 3 });
    assert.ok(unknown.references.every((ref) => ref.access === 'unknown' && !ref.assignment));
    assert.ok(projectVariableTrace([{ id: 'copy' }, { id: 'loop' }], [], trace).nodes
        .every((node) => node.className.includes('variable-trace-has-unknown')));
});

test('C# operations and tags in unrecognized fields retain references with unresolved access', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A']), step('custom', {
            input: ref('A'),
            template: { type: 'String', value: '<%#Variable.A%>' },
            expression: expr('_context.Variables["A"].Value = GetVariableValue("A");'),
        }),
    ] });
    const trace = traceVariable(index, 'A');
    assert.deepEqual(trace.summary, { references: 4, steps: 1, reads: 0, writes: 0, unknown: 4 });
    assert.ok(trace.references.every((ref) => !ref.assignment));
});

test('expression references in unknown metadata retain locations without directions, assignments or parent targets', () => {
    const source = () => expr('_context.Variables["A"].Value = "x"; return GetVariableValue("A");',
        'string Helper() => GetVariableValue("A");');
    const payload = () => ({ type: 'String', value: 'Literal', extra: { value: [source()] } });
    const data = { cells: [start(['A']),
        step('known', { message: source() }, 'LogActivity'),
        // This captured field stores its expression flag as the string "true".
        step('choice', { allowedchoices: source() }, 'ChooseDocumentsActivity'),
        step('message', { message: payload() }, 'LogActivity'),
        step('update', { variableUpdates: { value: [{ variableToConfigure: ref('A'), variableValue: payload() }] } }, 'UpdateVariableActivity'),
        step('parent', { variableUpdates: { value: [{
            variableToConfigure: { type: 'Definition', value: { name: 'Parent', variable: ref('Destination') } }, variableValue: payload(),
        }] } }, 'UpdateParentVariableActivity'),
        step('output', { responseVariable: { extra: source() } }, 'HttpClientActivity'),
        step('custom', { expression: source() }, 'CustomActivity'),
        step('conditional', { waitType: expr('return DateTime.Now.ToString();'), envelopeId: source() }, 'WaitForSignatureActivity'),
    ] };
    const before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    const trace = traceVariable(index, 'A');
    const unknown = trace.references.filter((ref) => ref.source === 'expression' && !['known', 'choice'].includes(ref.id));
    assert.equal(unknown.length, 10);
    assert.ok(trace.references.every((ref) => ref.id !== 'conditional'), 'CLM hides and unsets envelopeId for this stored selector.');
    assert.ok(unknown.every((ref) => ref.access === 'unknown' && !ref.assignment && !ref.parentTarget && !ref.operation));
    assert.ok(unknown.every((ref) => Number.isInteger(ref.offset) && ref.line === 1 && ref.column > 0));
    assert.equal(unknown.filter((ref) => ref.path.endsWith('.additionalCode')).length, 0);
    const scopeIssues = index.diagnostics.filter((issue) => issue.code === 'unresolved-host-scope');
    assert.equal(scopeIssues.length, 7);
    assert.ok(scopeIssues.every((issue) => issue.path.endsWith('.additionalCode') && issue.access === 'unknown'));
    assert.deepEqual(trace.summary, { references: 15, steps: 7, reads: 2, writes: 1, unknown: 12 });
    assert.deepEqual(trace.references.filter((ref) => ref.access === 'write').map((ref) => ref.id), ['update']);
    for (const access of ['read', 'write']) assert.ok(traceVariable(buildVariableTraceIndex(data), 'A', { access }).references
        .every((ref) => ['known', 'choice', 'update'].includes(ref.id)));
    assert.deepEqual(data, before);
});

test('unresolved expression targets in unknown metadata do not claim a read or write in analysis notes', () => {
    const index = buildVariableTraceIndex({ cells: [step('message', { message: { type: 'String', value: 'Literal', extra:
        expr('string name = DateTime.Now.ToString(); _context.Variables[name].Value = "x"; return GetVariableValue(name);'),
    } }, 'LogActivity')] });
    assert.deepEqual(index.references, []);
    assert.equal(index.diagnostics.length, 2);
    for (const issue of index.diagnostics) {
        assert.equal(issue.code, 'dynamic-variable');
        assert.equal(issue.access, 'unknown');
        assert.doesNotMatch(issue.message, /read|write/);
        assert.equal(issue.path, 'message.extra.value.code');
        assert.ok(issue.column > 1);
    }
});

test('conditional effects survive tracing and filtering without adding write claims or interpreting unknown metadata', () => {
    const code = 'var a = (XmlDocument)_context.Variables["A"].Value; var b = (XmlDocument)_context.Variables["B"].Value; var n = DateTime.Now.Ticks > 0 ? a : b; n.InnerXml = "<Root/>"; return null;';
    const data = { cells: [start(['A', 'B']),
        step('conditional', { message: expr(code) }, 'LogActivity'),
        step('metadata', { expression: expr(code) }, 'CustomActivity'),
        step('update', { variableUpdates: { value: [{ variableToConfigure: ref('A'), variableValue: { type: 'String', value: 'configured' } }] } }, 'UpdateVariableActivity'),
    ] };
    const before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    assert.deepEqual(traceVariable(index, 'A').summary, { references: 5, steps: 3, reads: 1, writes: 1, unknown: 3 });
    assert.deepEqual(traceVariable(index, 'B').summary, { references: 4, steps: 2, reads: 1, writes: 0, unknown: 3 });
    for (const name of ['A', 'B']) {
        const unknown = traceVariable(index, name, { access: 'unknown' });
        const effect = unknown.references.find((ref) => ref.id === 'conditional');
        assert.equal(effect.conditional, true);
        assert.equal(effect.operation, 'mutation');
        assert.equal(effect.offset, code.indexOf('n.InnerXml'));
        assert.equal(effect.path, 'message.value.code');
        assert.ok(!effect.assignment);
        assert.equal(unknown.references.length, 3);
        assert.ok(unknown.references.filter((ref) => ref.id === 'metadata').every((ref) => !ref.operation && !ref.conditional && !ref.assignment));
        assert.ok(traceVariable(index, name, { access: 'read' }).references.every((ref) => !ref.conditional));
    }
    assert.deepEqual(traceVariable(index, 'A', { access: 'write' }).references.map((ref) => ref.id), ['update']);
    assert.equal(traceVariable(index, 'B', { access: 'write' }).references.length, 0);
    assert.deepEqual(index.diagnostics, []);
    assert.deepEqual(data, before);
});

test('assignment previews retain zero, false, empty strings and null without evaluating expressions', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A']), step('update', { variableUpdates: { value: [
            0, false, '', null,
        ].map((value) => ({ variableToConfigure: ref('A'), variableValue: { type: 'String', value } })) } }, 'UpdateVariableActivity'),
    ] });
    assert.deepEqual(traceVariable(index, 'A').references.map((item) => item.assignment.preview), ['0', 'false', '""', 'null']);
});

test('update roles apply only to actual rows, not similarly named nested metadata', () => {
    for (const activity of ['UpdateVariableActivity', 'UpdateVariableFromCSVActivity', 'UpdateParentVariableActivity']) {
        const index = buildVariableTraceIndex({ cells: [start(['A']), step('update', {
            variableUpdates: { value: [{
                variableToConfigure: activity === 'UpdateParentVariableActivity'
                    ? { type: 'Definition', value: { name: 'Parent', variable: ref('Destination') } } : ref('A'),
                variableValue: ref('A'),
                extra: { variableToConfigure: ref('A'), variableValue: ref('A') },
            }], metadata: { variableToConfigure: ref('A'), variableValue: ref('A') } },
        }, activity)] });
        const trace = traceVariable(index, 'A');
        const metadata = trace.references.filter((r) => /\.(extra|metadata)\./.test(r.path));
        assert.equal(metadata.length, 4);
        assert.ok(metadata.every((r) => r.access === 'unknown' && !r.assignment && !r.parentTarget));
        assert.equal(trace.summary.reads, 1);
        assert.equal(trace.summary.writes, activity === 'UpdateParentVariableActivity' ? 0 : 1);
    }
});

test('unrecognized nested members cannot inherit an input, output, or parent-assignment role', () => {
    const payload = () => ({ type: 'String', value: '<%#Variable.A%>', extra: {
        value: [ref('A'), { type: 'String', value: '<%#Variable.A%>' }],
    } });
    const data = { cells: [start(['A']),
        step('message', { message: payload() }, 'LogActivity'),
        step('update', { variableUpdates: { value: [{ variableToConfigure: ref('A'), variableValue: payload() }] } }, 'UpdateVariableActivity'),
        step('parent', { variableUpdates: { value: [{
            variableToConfigure: { type: 'Definition', value: { name: 'Parent', variable: ref('Destination') } }, variableValue: payload(),
        }] } }, 'UpdateParentVariableActivity'),
        step('output', { responseVariable: { value: { extra: { value: ref('A') } } } }, 'HttpClientActivity'),
    ] };
    const before = structuredClone(data);
    const trace = traceVariable(buildVariableTraceIndex(data), 'A');
    const metadata = trace.references.filter((r) => r.path.includes('.extra.'));
    assert.equal(metadata.length, 7);
    assert.ok(metadata.every((r) => r.access === 'unknown' && !r.assignment && !r.parentTarget));
    assert.equal(trace.summary.reads, 3);
    assert.equal(trace.summary.writes, 1);
    assert.ok(trace.references.find((r) => r.id === 'parent' && r.access === 'read').parentTarget);
    assert.deepEqual(data, before);
});

test('known structured input paths keep their roles while adjacent metadata stays unknown', () => {
    const operand = { leftOperand: ref('A'), rightOperand: ref('A'), extra: { leftOperand: ref('A') } };
    const cells = [start(['A']),
        step('condition', { condition: { value: { conditions: [{ conditions: [operand] }] } } }, 'RuleActivity'),
        step('decision', { decisions: { value: { decisions: [{ condition: { conditions: [operand] } }] } } }, 'DecisionActivity'),
        step('pair', { headers: { type: 'InputUpdate', value: [{ inputName: 'Variable.A', inputValue: '<%#Variable.A%>', extra: { inputValue: ref('A') } }] } }, 'HttpClientActivity'),
        step('metadata', { metadata: { value: [{ variableValue: ref('A'), extra: { variableValue: ref('A') } }] } }, 'UpdateDocumentMetadataActivity'),
        step('recipient', { esignatureRecipients: { value: [{ type: 'ESignatureRecipient', value: {
            recipient: ref('A'), firstName: ref('A'), extra: { recipient: ref('A') },
        } }] } }, 'ReviewAndSendForSignatureActivity'),
        step('document', { useDSTemplates: { type: 'String', value: 'esignatureDocuments' }, esignatureDocuments: { value: [{ type: 'ESignatureDocument', value: {
            document: { value: [ref('A')] }, esignatureTemplates: { value: [ref('A')] }, extra: { document: ref('A') },
        } }] } }, 'ReviewAndSendForSignatureActivity'),
    ];
    const trace = traceVariable(buildVariableTraceIndex({ cells }), 'A');
    assert.equal(trace.references.filter((r) => r.path.includes('.extra.')).length, 6);
    for (const reference of trace.references) assert.equal(reference.access, reference.path.includes('.extra.') ? 'unknown' : 'read', reference.path);
    assert.equal(trace.summary.reads, 11);
});

test('configured writes retain previews while assignments inside their expressions stay unresolved', () => {
    const index = buildVariableTraceIndex({ cells: [start(['A', 'B']),
        step('update', { variableUpdates: { value: [{ variableToConfigure: ref('A'),
            variableValue: expr('_context.Variables["B"].Value = "written"; return "returned";'),
        }] } }, 'UpdateVariableActivity'),
        step('csv', { variableUpdates: { value: [{ variableToConfigure: ref('A') }] } }, 'UpdateVariableFromCSVActivity'),
    ] });
    const assignments = traceVariable(index, 'A').references.map((r) => r.assignment.preview);
    assert.deepEqual(assignments, ['Expression result', 'No CSV field configured']);
    const expressionTarget = traceVariable(index, 'B');
    assert.equal(expressionTarget.references[0].assignment, undefined);
    assert.equal(expressionTarget.references[0].operation, 'assignment');
    assert.equal(expressionTarget.summary.writes, 0);
    assert.equal(expressionTarget.summary.unknown, 1);
});

test('resolves chooser paths at their first segment and filters schema paths at segment boundaries', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A', 'A.B']),
        step('one', { inputs: [ref('A.B.Name'), ref('A.C.Name'), ref('A.C.Name2'), ref('A.C.Name.More')] }),
    ] });
    assert.equal(traceVariable(index, 'A.B').summary.references, 0);
    assert.equal(traceVariable(index, 'A').summary.references, 4);
    assert.equal(traceVariable(index, 'A', { path: 'A.C.Name' }).summary.references, 2);
});

test('tracks undeclared names, system values, unused declarations, and duplicate declarations', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['Unused', 'Unused']),
        step('one', { input: ref('Missing.Field'), system: { type: 'String', value: '<%#System.uid%>' } }),
    ] });
    assert.equal(index.variables.length, 3);
    assert.equal(traceVariable(index, 'Missing').variable.declared, false);
    assert.equal(traceVariable(index, 'System.uid').variable.type, 'System');
    assert.equal(traceVariable(index, 'Unused').summary.references, 0);
    assert.equal(index.diagnostics[0].code, 'duplicate-declaration');
});

test('matches live chooser roots even when imported declarations contain dots', () => {
    for (const sample of clmPaths.pathCases) {
        const data = { cells: [start(clmPaths.declarations.map(item => item.value.name)),
            step('output', { outputDocuments: ref(sample.path) }, 'FindDocumentActivity')] };
        const index = buildVariableTraceIndex(data);
        assert.equal(index.references[0].variable, sample.resolved ?? sample.path.split('.')[0], sample.path);
        assert.equal(traceVariable(index, index.references[0].variable).variable.declared, sample.resolved !== null);
    }
});

test('iterator source paths keep their first-segment owner despite dotted imported declarations', () => {
    const initial = start(['Payload', 'Payload.Root']);
    initial.definedVariables.value.push({ type: 'Iterator', value: {
        name: 'Item', displayType: 'Iterator', path: 'Payload.Root.Value',
    } });
    const index = buildVariableTraceIndex({ cells: [initial] });
    assert.deepEqual(traceVariable(index, 'Item').variable.iteratorSource,
        { path: 'Payload.Root.Value', variable: 'Payload', declared: true });
    assert.deepEqual(traceVariable(index, 'Payload').variable.usedByIterators, ['Item']);
    assert.equal(traceVariable(index, 'Payload.Root').summary.references, 0);
});

test('keeps CLM expression keys separate from getter paths and system values', () => {
    const initial = start(['Payload', 'System', 'uid', 'Discount%']);
    initial.definedVariables.value.push({ type: 'System', value: { name: 'Date', displayType: 'System' } });
    const data = { cells: [initial, ...clmRuntime.lookupCases.map(sample =>
        step(sample.name, { message: expr(`return ${sample.expression};`) }, 'LogActivity'))] };
    const index = buildVariableTraceIndex(data);
    for (const sample of clmRuntime.lookupCases) {
        const found = index.references.filter(ref => ref.id === sample.name);
        assert.equal(found.length, 1, sample.name);
        assert.equal(found[0].targetKind, sample.targetKind, sample.name);
    }
    assert.deepEqual(traceVariable(index, 'Payload').references.map(ref => ref.id).sort(),
        ['get root', 'get child', 'get missing child', 'variables root', 'xml root'].sort());
    assert.deepEqual(traceVariable(index, 'Payload.Root.Value').references.map(ref => ref.id).sort(),
        ['variables child', 'xml child'].sort());
    assert.equal(traceVariable(index, 'Payload.Root.Value').variable.declared, false);
    assert.equal(traceVariable(index, 'Date').variable.type, 'Unknown');
    assert.deepEqual(traceVariable(index, 'Date').references.map(ref => ref.id), ['variables unqualified date']);
    const systemDate = index.variables.find(variable => variable.type === 'System' && variable.declared);
    assert.deepEqual(systemDate.references.map(ref => ref.id).sort(), ['get unqualified date', 'get system date'].sort());
    assert.equal(traceVariable(index, 'System.Date').variable.type, 'Unknown');
    assert.equal(traceVariable(index, 'System').summary.references, 0);
});

test('preserves lookup kinds through aliases and keeps mixed key/path uses separate', () => {
    const code = 'object value = DateTime.Now.Ticks == 0 ? GetVariableValue("A.B") : _context.Variables["A.B"].Value; value.ToString(); return null;';
    const found = findExpressionReferences(code);
    const uses = found.references.filter(ref => ref.offset === code.indexOf('value.ToString'));
    assert.deepEqual(uses.map(ref => ref.targetKind).sort(), ['key', 'path']);
    assert.equal(uses.find(ref => ref.targetKind === 'path').lookup, 'GetVariableValue');
    const index = buildVariableTraceIndex({ cells: [start(['A']), step('alias', { message: expr(code) }, 'LogActivity')] });
    assert.equal(traceVariable(index, 'A').references.length, 2);
    assert.equal(traceVariable(index, 'A.B').references.length, 2);
    assert.ok(traceVariable(index, 'A.B').references.every(ref => ref.targetKind === 'key'));
    assert.equal(traceVariable(index, 'A.B').variable.declared, false);
});

test('counts an alias use once when its getter and key resolve to the same variable', () => {
    const code = 'object value = DateTime.Now.Ticks == 0 ? GetVariableValue("A") : _context.Variables["A"].Value; value.ToString(); return null;';
    const index = buildVariableTraceIndex({ cells: [start(['A']), step('alias', { message: expr(code) }, 'LogActivity')] });
    const trace = traceVariable(index, 'A');
    assert.deepEqual(trace.summary, { references: 3, steps: 1, reads: 2, writes: 0, unknown: 1 });
    const use = trace.references.find(ref => ref.access === 'unknown');
    assert.equal(use.offset, code.indexOf('value.ToString'));
    assert.equal(use.targetKind, 'mixed');
    assert.equal(use.lookup, undefined);
});

test('collection lookup metadata comes from the bound indexer through aliases', () => {
    for (const lookup of ['Variables', 'XmlVariables']) {
        const code = `var collection = _context.${lookup}; return collection["Payload"].ValueString;`;
        const found = findExpressionReferences(code);
        assert.deepEqual(found.diagnostics, []);
        assert.equal(found.references.length, 1);
        assert.equal(found.references[0].lookup, lookup);
        assert.equal(found.references[0].targetKind, 'key');
    }
});

test('system lookups stay separate from locals while unverified child selections remain unresolved', () => {
    const index = buildVariableTraceIndex({ cells: [start(['uid', 'System.uid']),
        step('tags', { message: { type: 'String', value: '<%#System.uid%> <%#Variable.uid%>' } }, 'LogActivity'),
        step('selector', { variables: { type: 'Variable', value: [{ type: 'System', value: 'uid' }] } }, 'WorkflowActivity'),
        step('expression', { message: expr('return GetVariableValue("System.uid");') }, 'LogActivity'),
        step('collection', { message: expr('return _context.Variables["System.uid"].Value;') }, 'LogActivity'),
        step('qualified-local', { outputDocuments: ref('System.uid') }, 'FindDocumentActivity'),
    ] });
    assert.equal(traceVariable(index, 'uid').summary.reads, 1);
    assert.equal(traceVariable(index, 'System.uid').summary.reads, 1);
    assert.equal(traceVariable(index, 'System').summary.writes, 1);
    const system = index.variables.find((v) => v.type === 'System');
    assert.equal(system.summary.reads, 2);
    assert.notEqual(system.name, 'uid');
    assert.notEqual(system.name, 'System.uid');
    assert.equal(new Set(system.references.map((r) => r.value)).size, 1);
    assert.equal(traceVariable(index, system.name).summary.reads, 2);
    assert.ok(index.diagnostics.some(d => d.id === 'selector' && d.code === 'unsupported-workflow-variable-selection'));
});

test('Roslyn finds literal call locations while respecting CLM helper scope', () => {
    const code = [
        '// GetVariableValue("Comment")',
        'var s = "GetVariableValue(\\"String\\")";',
        '/* GetVariableValue("Comment2") */',
        'var a = GetVariableValue("A");',
        'var b = this.GetVariableValue(@"B");',
        'var c = GetVariableValue("\\u0043");',
        'var d = GetVariableValue("""D""");',
        'var e = GetVariableValue("Price+Tax");',
        'other.GetVariableValue("Other");',
    ].join('\n');
    const found = findExpressionReferences(code);
    assert.deepEqual(found.references.map((item) => item.value), ['A', 'C', 'D', 'Price+Tax']);
    assert.equal(found.references[0].line, 4);
    assert.equal(found.references[0].column, 9);
    assert.deepEqual(found.diagnostics.map((issue) => [issue.code, issue.line]), [['unresolved-host-scope', 5]]);
    const index = buildVariableTraceIndex({ cells: [
        start(['A', 'B']), step('one', { expression: expr('return GetVariableValue("A");', 'string Helper() => GetVariableValue("B");') }),
    ] });
    assert.deepEqual(traceVariable(index, 'B').references, []);
    assert.equal(index.diagnostics.find((issue) => issue.code === 'unresolved-host-scope').path, 'expression.value.additionalCode');
});

test('dynamic targets remain unresolved while compiler constants include raw strings', () => {
    const code = [
        'string name = DateTime.Now.ToString(), suffix = name;',
        'GetVariableValue(name);',
        'GetVariableValue("A" + suffix);',
        'GetVariableValue("");',
        'GetVariableValue($"A{suffix}");',
        'GetVariableValue("""\n  A\n  """);',
    ].join('\n');
    const found = findExpressionReferences(code);
    assert.deepEqual(found.references.map((ref) => ref.value), ['A']);
    assert.equal(found.diagnostics.filter((issue) => issue.code === 'dynamic-variable').length, 4);
    assert.equal(found.diagnostics.length, 4, 'Only actual unresolved lookups should produce notes.');
});

test('empty variable selections are silent while populated unreadable selections retain a location', () => {
    const empty = [undefined, null, '', [], { type: 'String' }, { type: 'String', value: '' },
        { type: 'String', value: null }, { type: 'Variable', value: { type: 'Xml' } }];
    const data = { cells: [start(['A']), step('empty', {
        unset: { type: 'Variable' },
        ...Object.fromEntries(empty.map((value, i) => [`input${i}`, { type: 'Variable', value }])),
        collection: { type: 'Variable', value: [{ type: 'String' }, null, { type: 'Xml', value: '' }] },
    })] };
    assert.deepEqual(buildVariableTraceIndex(data).diagnostics, []);
    const broken = buildVariableTraceIndex({ cells: [step('broken', {
        input: { type: 'Variable', value: { type: 'Xml', unexpected: 'A' } },
    })] });
    assert.equal(broken.diagnostics.length, 1);
    assert.equal(broken.diagnostics[0].code, 'unsupported-reference');
    assert.equal(broken.diagnostics[0].path, 'input');
    assert.equal(broken.references.length, 0);
});

test('interpolation text, escaped braces, comments and format strings do not create speculative notes', () => {
    const samples = [
        'return $"Hello {123}";',
        String.raw`return $"GetVariableValue(\"Fake\") {{GetVariableValue(\"Fake\")}}";`,
        'return $"{123:GetVariableValue(Fake)}";',
        'return $"{123 /* GetVariableValue(\"Fake\") */}";',
        'return $$"""literal {GetVariableValue("Fake")} {{123}}""";',
        'return $"{\"GetVariableValue(\\\"Fake\\\")\"}";',
        'return $"{other.GetVariableValue(\"Fake\")}";',
    ];
    for (const code of samples) assert.deepEqual(findExpressionReferences(code), { references: [], diagnostics: [] }, code);
});

test('interpolation expressions preserve actual variable lookups and source positions', () => {
    const samples = [
        'return $"Hello {GetVariableValue(\"A\")}";',
        'return $@"Hello {GetVariableValue(\"A\")}";',
        'return @$"Hello {GetVariableValue(\"A\")}";',
        'return $"Outer {$\"Inner {GetVariableValue(\"A\")}\"}";',
        'return $"{new { Value = GetVariableValue(\"A\") }}";',
        'return $"{GetVariableValue(\"A\"),10:GetVariableValue(Fake)}";',
        'return $$"""\nliteral {GetVariableValue("Fake")}\nactual {{GetVariableValue("A")}}\n""";',
        'return $"{GetVariableValue(\"A\") /* } */}";',
    ];
    for (const code of samples) {
        const found = findExpressionReferences(code);
        assert.deepEqual(found.references.map((ref) => ref.value), ['A'], code);
        assert.deepEqual(found.diagnostics, [], code);
        const offset = code.indexOf('GetVariableValue("A")');
        assert.equal(found.references[0].offset, offset);
        assert.equal(found.references[0].line, code.slice(0, offset).split('\n').length);
        assert.equal(found.references[0].column, offset - code.lastIndexOf('\n', offset - 1));
    }
    const found = findExpressionReferences('return $"{_context.Variables[\"A\"].Value += GetVariableValue(\"B\")}";');
    assert.deepEqual(found.references.map((ref) => [ref.value, ref.access]), [['A', 'unknown'], ['B', 'read']]);
    assert.equal(found.references[0].operation, 'compound-assignment');
    const dynamic = findExpressionReferences('string name = DateTime.Now.ToString(), key = name; return $"{GetVariableValue(name)} {_context.Variables[key].Value}";');
    assert.deepEqual(dynamic.references, []);
    assert.deepEqual(dynamic.diagnostics.map((issue) => issue.code), ['dynamic-variable', 'dynamic-variable']);
});

test('notes follow the selected variable while unresolved targets remain discoverable', () => {
    const index = buildVariableTraceIndex({ cells: [start(['A', 'B', 'B'])] });
    assert.equal(index.diagnostics.length, 1);
    assert.deepEqual(traceVariable(index, 'A').diagnostics, []);
    const duplicate = traceVariable(index, 'B').diagnostics[0];
    assert.equal(duplicate.code, 'duplicate-declaration');
    assert.equal(duplicate.id, 'start');
    assert.equal(duplicate.path, 'definedVariables.value.2.value.name');
    const unresolved = buildVariableTraceIndex({ cells: [start(['A', 'B']), step('lookup', {
        expression: expr('return GetVariableValue(name);'),
    })] });
    for (const name of ['A', 'B']) assert.equal(traceVariable(unresolved, name).diagnostics[0].code, 'unresolved-host-call');
});

test('unresolved calls do not create bogus variables, and exports omit code and secret assignments', () => {
    const initial = start([]);
    initial.definedVariables.value = [variable('A', { isSecret: true })];
    const index = buildVariableTraceIndex({ cells: [
        initial,
        step('one', { expression: expr('return GetVariableValue(name); // secret-text'), variableUpdates: { value: [{
            variableToConfigure: ref('A'), variableValue: { type: 'String', value: 'secret-value' },
        }] } }, 'UpdateVariableActivity'),
    ] });
    const trace = traceVariable(index, 'A');
    assert.equal(index.variables.length, 1);
    assert.equal(trace.diagnostics[0].code, 'unresolved-host-call');
    assert.equal(trace.variable.secret, true);
    assert.equal(JSON.stringify(trace).includes('secret-text'), false);
    assert.equal(JSON.stringify(trace).includes('secret-value'), false);
});

test('connecting routes handle branches, cycles, disconnected steps and dangling links', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A']), step('writer', { input: ref('A') }), step('middle'),
        step('reader', { input: ref('A') }), step('dead'), step('isolated', { input: ref('A') }),
        link('start', 'writer'), link('writer', 'middle'), link('middle', 'reader'),
        link('reader', 'writer'), link('writer', 'dead'), link('dead', 'missing'),
    ] });
    const trace = traceVariable(index, 'A');
    assert.deepEqual(new Set(trace.routes.nodeIds), new Set(['writer', 'middle', 'reader', 'isolated']));
    assert.deepEqual(trace.routes.edgeIds, ['writer-middle', 'middle-reader', 'reader-writer']);
});

test('canvas projection preserves data and selection and can be cleared', () => {
    const index = buildVariableTraceIndex({ cells: [start(['A']), step('read', { message: ref('Variable.A') }, 'LogActivity'), step('other')] });
    const nodes = [{ id: 'read', selected: true, data: { field: 'value' } }, { id: 'other' }];
    const edges = [{ id: 'edge', selected: true }];
    const before = structuredClone({ nodes, edges });
    const projection = projectVariableTrace(nodes, edges, traceVariable(index, 'A'));
    assert.equal(projection.nodes[0].className, 'variable-trace-read');
    assert.equal(projection.nodes[1].className, 'variable-trace-muted');
    assert.equal(projection.nodes[0].selected, true);
    assert.equal(projection.nodes[0].data, nodes[0].data);
    assert.deepEqual({ nodes, edges }, before);
    assert.equal(projectVariableTrace(nodes, edges, null).nodes, nodes);
});

test('analysis updates after immutable edits, rename, undo and removal', () => {
    const original = { cells: [start(['A', 'B']), step('one', { field: ref('A') })] };
    assert.equal(traceVariable(buildVariableTraceIndex(original), 'A').summary.references, 1);
    const edited = { cells: [original.cells[0], step('one', { field: ref('B') })] };
    assert.equal(traceVariable(buildVariableTraceIndex(edited), 'A').summary.references, 0);
    assert.equal(traceVariable(buildVariableTraceIndex(edited), 'B').summary.references, 1);
    assert.equal(traceVariable(buildVariableTraceIndex(original), 'A').summary.references, 1);
    const renamed = { cells: [start(['C']), step('one', { field: ref('C') })] };
    assert.equal(traceVariable(buildVariableTraceIndex(renamed), 'A'), null);
    assert.equal(traceVariable(buildVariableTraceIndex({ cells: [original.cells[0]] }), 'A').summary.references, 0);
});

test('handles empty, incomplete, unsupported, and deeply nested input without recursive overflow', () => {
    for (const input of [undefined, {}, { cells: null }, { cells: [null, 5] }]) assert.equal(buildVariableTraceIndex(input).references.length, 0);
    let field = ref('A');
    for (let i = 0; i < 2000; i++) field = { nested: field };
    const index = buildVariableTraceIndex({ cells: [
        start(['A']), step('deep', { field, unset: { type: 'Variable' }, unsupported: { type: 'Variable', value: { unexpected: 'A' } } }),
    ] });
    assert.equal(index.references.length, 1);
    assert.equal(index.diagnostics[0].code, 'unsupported-reference');
});

test('bundled workflow traces expressions and typed references without modifying the export', () => {
    const data = JSON.parse(fs.readFileSync(new URL('../data/data.json', import.meta.url), 'utf8'));
    const original = JSON.stringify(data);
    const index = buildVariableTraceIndex(data);
    assert.ok(index.references.length > 50);
    assert.deepEqual(index.diagnostics, [], 'The bundled workflow should not generate empty-picker warnings.');
    assert.equal(traceVariable(index, 'VendorEmail').references.some((ref) => ref.source === 'expression'), true);
    assert.equal(traceVariable(index, 'ContractFolder').summary.writes > 0, true);
    for (const name of ['Legal', 'SalesManager']) {
        const csv = traceVariable(index, name).references.find((ref) => ref.activityName === 'UpdateVariableFromCSVActivity');
        assert.equal(csv.access, 'write', 'CSV updates must retain their configured assignment targets.');
        assert.equal(csv.assignment.preview, 'CSV field "Approver"');
    }
    assert.equal(JSON.stringify(data), original);
});

test('recognizes merge syntax generated by the live CLM variable tree', () => {
    for (const sample of clm.templates) {
        const found = findTemplateReferences(`Before\n${sample.text} after`);
        assert.equal(found.references.length, 1);
        assert.equal(found.references[0].value, sample.path);
        assert.equal(found.references[0].line, 2);
        assert.equal(found.references[0].column, 1);
        assert.deepEqual(found.diagnostics, []);
    }
    const found = findTemplateReferences(
        'CustomerName is ordinary text; &lt;%#Variable.CustomerName%&gt; ' +
        '&#60;%#XmlVariables.Payload.Root.!Id%&#62; <%#Unknown.CustomerName%>'
    );
    assert.deepEqual(found.references.map((ref) => ref.value), ['CustomerName', 'Payload.Root.!Id', 'Unknown.CustomerName']);
    assert.equal(found.references[2].namespace, 'Unqualified');
    const index = buildVariableTraceIndex({ cells: [start(['CustomerName', 'Payload']),
        step('tag', { message: { type: 'String', value: '<%#Unknown.CustomerName%>' } }, 'LogActivity')] });
    assert.equal(index.references.length, 0);
    assert.equal(index.diagnostics[0].code, 'unresolved-merge-tag');
});

test('does not count a percent-name merge tag as a read despite CLM name-input acceptance', () => {
    const sample = clmPaths.nameCases.find(sample => sample.name === 'Discount%');
    assert.equal(sample.valid, true);
    for (const tag of [sample.textTag, sample.textTag.replace('<', '&lt;').replace('>', '&gt;')]) {
        const data = { cells: [start(['Discount%', 'uid']), step('log', {
            message: { type: 'String', value: `CONTROL:<%#Variable.uid%> ${tag}` },
        }, 'LogActivity')] };
        const before = structuredClone(data);
        const index = buildVariableTraceIndex(data);
        assert.equal(traceVariable(index, 'Discount%').summary.reads, 0);
        assert.equal(traceVariable(index, 'uid').summary.reads, 1);
        assert.equal(index.diagnostics.length, 1);
        assert.equal(index.diagnostics[0].offset, 26);
        assert.equal(index.diagnostics[0].path, 'message.value');
        assert.deepEqual(data, before);
    }
});

test('matches the expanded and literal merge tags from the completed CLM name matrix', () => {
    for (const sample of clmRuntime.mergeCases) {
        const found = findTemplateReferences(sample.tag);
        assert.equal(found.references.length, sample.expanded ? 1 : 0, sample.name);
        assert.equal(found.diagnostics.length, sample.expanded ? 0 : 1, sample.name);
        if (sample.expanded) assert.equal(found.references[0].value, sample.name);
        else assert.equal(sample.outcome, sample.tag);
    }
});

test('traces live CLM single, schema, system, and multi-variable chooser payloads', () => {
    const initial = start(['CustomerName', 'Payload']);
    initial.definedVariables.value.push({ type: 'System', value: { name: 'Date', displayType: 'System' } });
    const workflow = { cells: [
        initial,
        step('single', { subject: clm.single, body: clm.xmlPath, to: clm.system }, 'SendEmailActivity'),
        step('child', { variables: clm.collection, parameterVariableName: ref('Payload') }, 'WorkflowActivity'),
        step('empty-child', { variables: { type: 'Variable', value: [] } }, 'WorkflowActivity'),
        step('text', { message: { type: 'String', value: clm.templates.map((sample) => sample.text).join(' ') } }, 'LogActivity'),
    ] };
    const before = JSON.stringify(workflow);
    const index = buildVariableTraceIndex(workflow);
    assert.deepEqual(index.diagnostics, []);
    assert.equal(traceVariable(index, 'CustomerName').summary.reads, 3);
    assert.equal(traceVariable(index, 'Payload').summary.reads, 5);
    assert.equal(traceVariable(index, 'Date').variable.type, 'System');
    assert.equal(traceVariable(index, 'Date').summary.reads, 2);
    assert.equal(index.variables.some((item) => item.name === 'XmlVariables' || item.name === 'Variable' || item.name === 'System'), false);
    assert.equal(traceVariable(index, 'CustomerName').references.find((r) => r.id === 'child').path, 'variables.value.0.value');
    assert.equal(JSON.stringify(workflow), before);
});

test('matches output and input fields captured from the live CLM catalog', () => {
    const cells = [start(['A'])];
    for (const [i, { activity, field }] of clm.outputFields.entries()) {
        cells.push(step(`out-${i}`, { [field]: ref('A') }, activity));
    }
    for (const [i, { activity, field }] of clm.inputFields.entries()) {
        cells.push(step(`in-${i}`, { [field]: activity === 'WorkflowActivity' && field === 'variables'
            ? { type: 'Variable', value: [{ type: 'String', value: 'A' }] } : ref('A') }, activity));
    }
    const index = buildVariableTraceIndex({ cells });
    for (const reference of index.references) {
        const loop = ['ForLoopActivity', 'XPathForEachLoopActivity'].includes(reference.activityName);
        assert.equal(reference.access, reference.id.startsWith('out-') ? 'write' : loop ? 'unknown' : 'read', `${reference.activityName}.${reference.path}`);
    }
    for (const cell of cells.slice(1)) {
        const property = Object.keys(cell).find((key) => cell[key]?.type === 'Variable');
        const active = getTraceFieldContracts(cell)(property).active;
        assert.equal(index.references.some((ref) => ref.id === cell.id), active !== false, `${cell.activityName}.${property}`);
    }
});

test('recognizes literal context lookups accepted by the CLM compiler', () => {
    for (const sample of clm.expressions) {
        assert.equal(sample.success, true);
        assert.equal(findExpressionReferences(sample.code).references.length, 1, sample.code);
    }
    const code = [
        '// _context.XmlVariables["Comment"].ValueString',
        'var example = "_context.Variables[\\"String\\"]";',
        'var xml = this._context.XmlVariables[@"Payload"].ValueString;',
        'var value = _context.Variables["CustomerName"].Value;',
        'other._context.Variables["Other"].Value;',
        'string name = DateTime.Now.ToString(), suffix = name;',
        'var dynamicValue = _context.XmlVariables[name].Value;',
        '_context.Variables["Customer" + suffix].Value;',
        '_context.Variables[""].Value;',
    ].join('\n');
    const found = findExpressionReferences(code);
    assert.deepEqual(found.references.map((ref) => ref.value), ['CustomerName']);
    assert.equal(found.references[0].line, 4);
    assert.deepEqual(found.diagnostics.filter((issue) => issue.code === 'unresolved-host-scope').map((issue) => issue.line), [3]);
    assert.equal(found.diagnostics.filter((issue) => issue.code === 'dynamic-variable').length, 3);
    const index = buildVariableTraceIndex({ cells: [
        start(['Payload', 'CustomerName']),
        step('expression', { message: expr(code) }, 'LogActivity'),
    ] });
    assert.equal(traceVariable(index, 'Payload').summary.reads, 0);
    assert.equal(traceVariable(index, 'CustomerName').summary.reads, 1);
});

test('text assignments read merge variables while writing their configured target', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['A', 'B']),
        step('update', { variableUpdates: { value: [{
            variableToConfigure: ref('A'), variableValue: { type: 'String', value: 'Hello <%#Variable.B%>' },
        }] } }, 'UpdateVariableActivity'),
        step('metadata', { name: { type: 'String', value: '<%#Variable.B%>' }, plain: { type: 'String', value: 'B' } }),
        step('expression', { expression: expr('return "<%#Variable.B%>";') }),
    ] });
    assert.equal(traceVariable(index, 'A').summary.writes, 1);
    assert.equal(traceVariable(index, 'A').references[0].assignment.kind, 'template');
    assert.equal(traceVariable(index, 'B').summary.reads, 1);
    assert.equal(traceVariable(index, 'B').references[0].source, 'template');
    assert.equal(traceVariable(index, 'B').references[0].path, 'variableUpdates.value.0.variableValue.value');
});

test('filtering an XML child retains whole-variable writes and excludes sibling paths', () => {
    const index = buildVariableTraceIndex({ cells: [
        start(['Payload']),
        step('find', { outputDocuments: ref('Payload') }, 'FindDocumentActivity'),
        step('name', { subject: { type: 'String', value: '<%#XmlVariables.Payload.Documents.Document.Name%>' } }),
        step('description', { input: ref('Payload.Documents.Document.Description') }),
    ] });
    const trace = traceVariable(index, 'Payload', { path: 'Payload.Documents.Document.Name' });
    assert.deepEqual(trace.steps.map((item) => item.id), ['find', 'name']);
    assert.equal(trace.summary.writes, 1);
});

test('recovers plain and HTML-encoded CLM merge-tag references in the bundled export', () => {
    const data = JSON.parse(fs.readFileSync(new URL('../data/data.json', import.meta.url), 'utf8'));
    const index = buildVariableTraceIndex(data);
    assert.equal(index.references.filter((ref) => ref.source === 'template').length, 6);
    for (const [i, field] of [[9, 'status'], [10, 'newFolder'], [17, 'subject'], [17, 'notes'], [24, 'subject'], [24, 'notes']]) {
        assert.equal(index.references.filter((ref) => ref.id === data.cells[i].id && ref.path === `${field}.value` && ref.source === 'template').length, 1);
    }
});

test('expression assignments retain their syntax without claiming persisted CLM updates', () => {
    const code = [
        '_context.Variables["A"].Value = GetVariableValue("B");',
        '_context.XmlVariables["Payload"].ValueString = "<Root/>";',
        '_context.Variables["A"].Value += "suffix";',
        'var equal = _context.Variables["B"].Value == "value";',
    ].join('\n');
    const index = buildVariableTraceIndex({ cells: [
        start(['A', 'B', 'Payload']), step('code', { message: expr(code) }, 'LogActivity'),
    ] });
    assert.deepEqual(traceVariable(index, 'A').references.map((ref) => [ref.access, ref.operation]), [['unknown', 'assignment'], ['unknown', 'compound-assignment']]);
    assert.equal(traceVariable(index, 'Payload').summary.writes, 0);
    assert.equal(traceVariable(index, 'Payload').references[0].assignment, undefined);
    assert.equal(traceVariable(index, 'Payload').references[0].operation, 'assignment');
    assert.equal(traceVariable(index, 'B').summary.reads, 2);
    assert.equal(traceVariable(index, 'B').summary.writes, 0);
});

test('recognizes caret references observed in a saved CLM workflow as runtime values', () => {
    const index = buildVariableTraceIndex({ cells: [
        start([]),
        step('email', { note: { type: 'String', value: clm.runtimeTemplates.join('\n') } }, 'EmailDocumentActivity'),
    ] });
    assert.deepEqual(index.diagnostics, []);
    assert.deepEqual(index.variables.map((v) => v.name), ['^ApproveComments', '^ApproveCompletedBy', '^ApproveUncompleted']);
    for (const variable of index.variables) {
        assert.equal(variable.type, 'Runtime');
        assert.equal(variable.summary.reads, 1);
        assert.equal(variable.summary.writes, 0);
    }
});

test('compiler directions handle parentheses, adjacent unary operators, aliases and constant targets', () => {
    const code = [
        '(_context.Variables["A"].Value) = "new";',
        'var plus = _context.Variables["A"].Value + +1;',
        'var values = (_context).Variables; values["A"].Value += 1;',
        'var item = values["B"]; item.Value = "new";',
        'const string key = "C"; return GetVariableValue(key + ".Name");',
    ].join('\n');
    const found = findExpressionReferences(code);
    assert.deepEqual(found.references.map(({ value, access }) => [value, access]), [
        ['A', 'unknown'], ['A', 'unknown'], ['A', 'unknown'], ['B', 'unknown'], ['C.Name', 'read'],
    ]);
    assert.deepEqual(found.references.filter((ref) => ref.operation).map((ref) => ref.operation), ['assignment', 'unresolved', 'unresolved', 'assignment']);
    assert.deepEqual(found.diagnostics, []);
});

test('local and helper declarations with host names are resolved by symbols', () => {
    const conflict = findExpressionReferences('string GetVariableValue(string name) => name; return GetVariableValue("A");');
    assert.deepEqual(conflict.references, []);
    assert.deepEqual(conflict.diagnostics.map((issue) => issue.code), ['unresolved-host-call']);
    assert.deepEqual(findExpressionReferences('return Read();', 'string GetVariableValue(string name) => name; string Read() => GetVariableValue("A");'), { references: [], diagnostics: [] });
    assert.deepEqual(findExpressionReferences('var _context = new { Variables = new System.Collections.Generic.Dictionary<string, string>() }; return _context.Variables["A"];'), { references: [], diagnostics: [] });
});

test('unresolved targets retain proven direction, and escaping context aliases produce a concrete note', () => {
    const found = findExpressionReferences('string name = DateTime.Now.ToString(); GetVariableValue(name); _context.Variables[name].Value = "new";');
    assert.deepEqual(found.references, []);
    assert.deepEqual(found.diagnostics.map(({ code, access }) => [code, access]), [['dynamic-variable', 'read'], ['dynamic-variable', 'unknown']]);
    const escape = findExpressionReferences('var c = _context; Pass(c);');
    assert.deepEqual(escape.references, []);
    assert.ok(escape.diagnostics.some((d) => d.code === 'unresolved-host-use'));
});

test('inactive saved selectors are excluded, including cascading conditions and captured defaults', () => {
    const data = { cells: [start(['A']),
        step('document', { waitType: { type: 'String', value: 'document' }, envelopeId: ref('A') }, 'WaitForSignatureActivity'),
        step('default', { envelopeId: ref('A') }, 'WaitForSignatureActivity'),
        step('envelope', { waitType: { type: 'String', value: 'envelopeId' }, envelopeId: ref('A') }, 'WaitForSignatureActivity'),
        step('hidden-cascade', { textSourceType: { type: 'String', value: 'text' }, selectConfigurationDocument: { type: 'Bool', value: true }, configurationType: { type: 'String', value: 'variable' }, etlConfigXmlVariable: ref('A') }, 'WriteTextDocumentActivity'),
        step('typed', { textSourceType: { type: 'String', value: 'variable' }, sourceXmlVariable: { type: 'String', value: 'A' } }, 'WriteTextDocumentActivity'),
    ] };
    const before = structuredClone(data);
    const trace = traceVariable(buildVariableTraceIndex(data), 'A');
    assert.deepEqual(trace.references.map(({ id, access }) => [id, access]), [['envelope', 'read'], ['typed', 'read']]);
    assert.deepEqual(data, before);
});

test('expression-typed mode selectors do not satisfy CLM literal selector rules', () => {
    const index = buildVariableTraceIndex({ cells: [start(['A']), step('conditional', {
        waitType: expr('return GetVariableValue("A");'), envelopeId: ref('A'),
    }, 'WaitForSignatureActivity')] });
    assert.equal(index.references.some((ref) => ref.path.startsWith('envelopeId')), false);
    assert.equal(index.references.find((ref) => ref.path.startsWith('waitType')).access, 'unknown');
});

test('variable metadata follows stored flags, never a familiar name', () => {
    const index = buildVariableTraceIndex({ cells: [start(['Comments', 'System'])] });
    for (const name of ['Comments', 'System']) assert.equal(traceVariable(index, name).variable.origin, 'workflow');
});
