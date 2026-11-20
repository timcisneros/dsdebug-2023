import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConsoleCompletions } from '../src/components/ConsoleContainer/completionResolver.js';

const workflowIndex = {
    cellsById: new Map([
        [
            'node-1',
            {
                id: 'node-1',
                activityName: 'SearchActivity',
                settings: {
                    type: 'Settings',
                    value: { enabled: false },
                },
            },
        ],
        [
            'link-1',
            {
                id: 'link-1',
                type: 'springcm.Link',
                source: { id: 'node-1' },
                target: { id: 'node-2' },
            },
        ],
    ]),
    nodeCells: [
        {
            id: 'node-1',
            activityName: 'SearchActivity',
            settings: {
                type: 'Settings',
                value: { enabled: false },
            },
        },
    ],
    edgeCells: [
        {
            id: 'link-1',
            type: 'springcm.Link',
            source: { id: 'node-1' },
            target: { id: 'node-2' },
        },
    ],
    startActivity: { definedVariables: { value: [] } },
};

const dependencies = {
    activityNames: ['SearchActivity'],
    aliases: { search: 'node-1', stale: 'missing' },
    getAvailableTemplates: () => ['Approval'],
    getNodeFieldNames: (id, mode) =>
        id === 'node-1' && mode === 'set' ? ['settings'] : [],
    getWorkflowIndex: () => workflowIndex,
    macros: {
        cleanup: {
            name: 'cleanup',
            command: 'node list',
            parsedCommands: [],
        },
    },
    resolveAlias: (value) => (value === 'search' ? 'node-1' : value),
    variableTemplates: [],
    variableTypes: ['Text'],
};

const completionContext = (overrides) => ({
    argumentIndex: 1,
    commandName: 'node',
    completingCommand: false,
    hasPipelineInput: false,
    inComment: false,
    pipelineCommands: [],
    token: '',
    words: ['node', 'select', ''],
    ...overrides,
});

test('completes variable trace names', () => {
    const traceDependencies = {
        ...dependencies,
        getWorkflowIndex: () => ({
            ...workflowIndex,
            startActivity: { definedVariables: { value: [{ value: { name: 'Contract' } }] } },
        }),
    };
    assert.deepEqual(resolveConsoleCompletions(completionContext({
        commandName: 'variable', words: ['variable', 'trace', ''],
    }), traceDependencies), ['Contract']);
});

test('completion provider returns only active references for the resource', () => {
    assert.deepEqual(
        resolveConsoleCompletions(completionContext(), dependencies),
        ['node-1', 'search']
    );
});

test('completion provider limits piped resources to compatible actions', () => {
    assert.deepEqual(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 0,
                hasPipelineInput: true,
                words: ['node', ''],
            }),
            dependencies
        ),
        ['delete', 'select']
    );
});

test('completes only structured values for patch commands', () => {
    const completions = resolveConsoleCompletions(
        completionContext({
            argumentIndex: 2,
            commandName: 'node',
            token: '',
            words: ['node', 'patch', 'node-1', ''],
        }),
        dependencies
    );

    assert.equal(completions.includes('settings.value'), true);
    assert.equal(completions.includes('settings'), false);
    assert.equal(completions.includes('activityName'), false);
});

test('completes schema-backed node field commands', () => {
    assert.deepEqual(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 1,
                commandName: 'node',
                token: '',
                words: ['node', 'field', ''],
            }),
            dependencies
        ),
        ['expression', 'set', 'unset']
    );
    assert.deepEqual(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 2,
                commandName: 'node',
                token: '',
                words: ['node', 'field', 'set', ''],
            }),
            dependencies
        ),
        ['node-1', 'search']
    );
    assert.deepEqual(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 3,
                commandName: 'node',
                token: '',
                words: ['node', 'field', 'set', 'node-1', ''],
            }),
            dependencies
        ),
        ['settings']
    );
});

test('completes macros only as standalone commands', () => {
    assert.equal(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 0,
                commandName: '',
                completingCommand: true,
                token: 'cl',
                words: ['cl'],
            }),
            dependencies
        ).includes('cleanup'),
        true
    );
    assert.equal(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 0,
                commandName: '',
                completingCommand: true,
                hasPipelineInput: true,
                token: 'cl',
                words: ['cl'],
            }),
            dependencies
        ).includes('cleanup'),
        false
    );
});

test('completes macro actions and deletion names', () => {
    assert.deepEqual(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 0,
                commandName: 'macro',
                token: '',
                words: ['macro', ''],
            }),
            dependencies
        ),
        ['create', 'delete', 'list']
    );
    assert.deepEqual(
        resolveConsoleCompletions(
            completionContext({
                argumentIndex: 1,
                commandName: 'macro',
                token: '',
                words: ['macro', 'delete', ''],
            }),
            dependencies
        ),
        ['cleanup']
    );
});
