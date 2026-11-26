import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildWorkflowRelationships,
    getChildWorkflowReference,
    workflowCallKey,
} from '../src/utils/workflowRelationships.js';
import { getSubWorkflowTrace } from '../src/utils/subWorkflowTrace.js';
import { buildVariableTraceIndex, traceVariable } from '../src/utils/variableTrace.js';

const field = (type, value) => ({ type, value });
const declaration = (type, name) => field(type, { name });
const step = (id, activityName, fields) => ({ id, type: 'springcm.Step', activityName, ...fields });
const workflow = (id, title, variables, steps = []) => ({
    id,
    initialData: {
        cells: [
            step('start', 'StartActivity', {
                workflowName: field('String', title),
                definedVariables: field('Variable', variables),
            }),
            ...steps,
        ],
    },
});
const call = (name, version) => step('call', 'WorkflowActivity', {
    workflow: field('Definition', { name, version }),
    variables: field('Variable', [field('String', 'Token')]),
    parameterVariableName: field('Variable', field('Xml', 'Payload')),
});
const pinnedCall = call('Review', '7');
const parent = workflow('parent', 'Intake', [declaration('String', 'Token'), declaration('Xml', 'Payload')], [pinnedCall]);
const child = workflow('child', 'Review', [declaration('String', 'Token'), declaration('Xml', 'Params')], [
    step('update', 'UpdateParentVariableActivity', {
        variableUpdates: field('VariableUpdate', [
            {
                variableToConfigure: field('Definition', { name: 'Intake', version: '2', variable: field('String', 'Token') }),
                variableValue: field('Variable', field('String', 'Token')),
            },
            {
                variableToConfigure: field('Definition', { name: 'Other parent', variable: field('String', 'Token') }),
                variableValue: field('String', 'Ignored'),
            },
        ]),
    }),
]);
const key = workflowCallKey('parent', 'call');
const associations = new Map([[key, { name: 'Review', version: '7', targetId: 'child' }]]);

const trace = (document, name) => {
    const initial = buildVariableTraceIndex(document.initialData);
    const nameKeys = new Map(initial.nameRequests.map((key) => [key, key]));
    return traceVariable(buildVariableTraceIndex(document.initialData, undefined, nameKeys), name);
};

test('reads published, pinned, and expression targets from CLM’s stored definition', () => {
    assert.deepEqual(getChildWorkflowReference(pinnedCall.workflow), { status: 'literal', name: 'Review', version: '7' });
    assert.deepEqual(getChildWorkflowReference(call('Review').workflow), { status: 'literal', name: 'Review', version: null });
    assert.deepEqual(getChildWorkflowReference(call(field('Expression', { code: 'return "Review";' })).workflow), { status: 'dynamic' });
    assert.deepEqual(getChildWorkflowReference(call('Review', field('Expression', {})).workflow), { status: 'dynamic' });
});

test('associations are scoped to one calling step and its current target', () => {
    const other = workflow('other', 'Review', [], [call('Review', '7')]);
    const documents = [parent, child, other];
    const untouched = structuredClone(documents);
    const initial = buildWorkflowRelationships(documents, new Map());
    assert.deepEqual(initial.calls.get(key).candidates.map(({ id }) => id), ['child', 'other']);
    assert.equal(initial.calls.get(key).target, undefined);
    const linked = buildWorkflowRelationships(documents, associations);
    assert.equal(linked.calls.get(key).target.id, 'child');
    assert.equal(linked.calls.get(workflowCallKey('other', 'call')).target, undefined);
    assert.deepEqual(linked.callersByDocument.get('child').map(({ key }) => key), [key]);
    assert.deepEqual(documents, untouched);

    const changed = { ...parent, session: {
        data: { cells: [parent.initialData.cells[0], call('Review', '8')] },
    } };
    assert.equal(buildWorkflowRelationships([changed, child], associations).calls.get(key).target, undefined);
    assert.equal(buildWorkflowRelationships([parent, other], associations).calls.get(key).target, undefined);
});

test('traces configured inputs and parent updates across only the associated call', () => {
    const related = buildWorkflowRelationships([parent, child], associations);
    assert.deepEqual(getSubWorkflowTrace(related, 'parent', trace(parent, 'Token')).map((item) =>
        [item.kind, item.direction, item.variableName ?? item.stepId, item.path, item.version]), [
        ['input', 'child', 'Token', 'variables.value.0.value', undefined],
        ['update', 'child', 'update', 'variableUpdates.value.0.variableToConfigure', '2'],
    ]);
    assert.deepEqual(getSubWorkflowTrace(related, 'parent', trace(parent, 'Payload')).map((item) =>
        [item.field, item.variableName]), [['parameterVariableName', 'Params']]);
    assert.deepEqual(getSubWorkflowTrace(related, 'child', trace(child, 'Params')).map((item) =>
        [item.direction, item.variableName]), [['caller', 'Payload']]);
    assert.deepEqual(getSubWorkflowTrace(related, 'child', trace(child, 'Token')).map((item) =>
        [item.kind, item.direction, item.variableName]), [
        ['input', 'caller', 'Token'],
        ['update', 'caller', 'Token'],
    ]);
    const unlinked = buildWorkflowRelationships([parent, child], new Map());
    assert.deepEqual(getSubWorkflowTrace(unlinked, 'parent', trace(parent, 'Token')), []);
});

test('a same-named variable with an incompatible child type is outside the transfer', () => {
    const incompatible = workflow('child', 'Review', [declaration('Number', 'Token')]);
    const related = buildWorkflowRelationships([parent, incompatible], associations);
    assert.deepEqual(getSubWorkflowTrace(related, 'parent', trace(parent, 'Token')), []);
});
