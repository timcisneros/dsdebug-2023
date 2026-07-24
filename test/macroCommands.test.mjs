import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createMacroDefinition,
    getMacroRecords,
} from '../src/components/ConsoleContainer/macroCommands.js';

const commandNames = new Set([
    'alias',
    'false',
    'macro',
    'node',
    'true',
]);

const createMacro = (name, source, aliases = {}) =>
    createMacroDefinition({
        aliases,
        commandNames,
        name,
        source,
    });

test('creates a parsed, normalized command macro', () => {
    const result = createMacro(
        'Setup_Search',
        'node create SearchActivity | alias create search && true'
    );

    assert.equal(result.ok, true);
    assert.equal(result.value.name, 'setup_search');
    assert.equal(result.value.parsedCommands.length, 2);
    assert.equal(result.value.parsedCommands[0].pipeline.length, 2);
});

test('rejects unsafe macro names and bodies', () => {
    assert.match(createMacro('node', 'true').error, /built-in/);
    assert.match(createMacro('two words', 'true').error, /Macro names/);
    assert.match(createMacro('saved', 'true', { Saved: 'node-1' }).error, /item alias/);
    assert.match(createMacro('saved', 'macro list').error, /cannot contain/);
    assert.match(createMacro('saved', 'missing command').error, /unknown command/);
    assert.match(createMacro('saved', "'").error, /Could not parse/);
});

test('lists macros without exposing parsed implementation details', () => {
    const alpha = createMacro('alpha', 'true').value;
    const beta = createMacro('beta', 'false').value;

    assert.deepEqual(getMacroRecords({ beta, alpha }), [
        { name: 'alpha', command: 'true' },
        { name: 'beta', command: 'false' },
    ]);
});
