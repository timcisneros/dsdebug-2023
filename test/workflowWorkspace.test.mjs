import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkflowFile, workflowTitle, workspaceReducer } from '../src/utils/workflowWorkspace.js';

const data = { cells: [{ id: 'shared-start', type: 'springcm.Circle', activityName: 'StartActivity', workflowName: { value: 'Same name' } }] };
const doc = (id, extra = {}) => ({ id, initialData: data, ...extra });

test('opening a batch preserves edits and permits duplicate names and cell ids in separate workflows', () => {
    const edited = doc('a', { starter: true, session: { dirty: true, canUndo: true } });
    const state = { documents: [edited], activeId: 'a' };
    const next = workspaceReducer(state, { type: 'open', documents: [doc('b'), doc('c')], replaceStarter: true });
    assert.deepEqual(next.documents.map((d) => d.id), ['a', 'b', 'c']);
    assert.equal(next.documents[0], edited);
    assert.equal(next.activeId, 'b');
});

test('file opening replaces only a pristine starter; explicit new tabs append', () => {
    const state = { documents: [doc('a', { starter: true })], activeId: 'a' };
    assert.deepEqual(workspaceReducer(state, { type: 'open', documents: [doc('b')], replaceStarter: true }).documents.map((d) => d.id), ['b']);
    assert.deepEqual(workspaceReducer(state, { type: 'open', documents: [doc('b')] }).documents.map((d) => d.id), ['a', 'b']);
    assert.equal(workspaceReducer(state, { type: 'open', documents: [] }), state);
    const undone = { documents: [doc('a', { starter: true, session: { dirty: false, canRedo: true } })], activeId: 'a' };
    assert.equal(workspaceReducer(undone, { type: 'open', documents: [doc('b')], replaceStarter: true }).documents.length, 2);
});

test('closing chooses the adjacent tab, preserves other sessions, and keeps an empty workspace usable', () => {
    const a = doc('a'), b = doc('b'), c = doc('c'), fallback = doc('new');
    let state = { documents: [a, b, c], activeId: 'b' };
    state = workspaceReducer(state, { type: 'close', id: 'a', fallback });
    assert.equal(state.activeId, 'b');
    assert.equal(state.documents[0], b);
    state = workspaceReducer(state, { type: 'close', id: 'b', fallback });
    assert.equal(state.activeId, 'c');
    state = workspaceReducer(state, { type: 'close', id: 'c', fallback });
    assert.deepEqual(state, { documents: [fallback], activeId: 'new' });
});

test('session reports and switching leave the other workflow state intact', () => {
    const first = doc('a', { session: { dirty: true } });
    const state = { documents: [first, doc('b')], activeId: 'a' };
    const updated = workspaceReducer(state, { type: 'report', id: 'b', session: { dirty: false } });
    assert.equal(updated.documents[0], first);
    const switched = workspaceReducer(updated, { type: 'activate', id: 'b' });
    assert.equal(switched.documents, updated.documents);
    assert.equal(switched.activeId, 'b');
    assert.equal(workspaceReducer(switched, { type: 'activate', id: 'missing' }), switched);
    assert.equal(workspaceReducer(switched, { type: 'report', id: 'closed', session: {} }), switched);
});

test('workflow file validation rejects unusable imports without transforming valid exports', () => {
    assert.deepEqual(parseWorkflowFile(JSON.stringify(data)), data);
    for (const text of ['no JSON', '{}', '{"cells":[null]}', '{"cells":[{}]}', JSON.stringify({ cells: [data.cells[0], data.cells[0]] })]) {
        assert.throws(() => parseWorkflowFile(text));
    }
    assert.equal(workflowTitle(data, 'fallback.json'), 'Same name');
    assert.equal(workflowTitle({ cells: [] }, 'child.json'), 'child');
});
