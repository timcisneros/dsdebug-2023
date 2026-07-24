import assert from 'node:assert/strict';
import test from 'node:test';

import {
    normalizeWorkflowInstances,
    resolveParityDefinition,
    validateParityScenario,
} from '../src/utils/clmParityRunner.js';

const definitions = [
    {
        definitionUid: 'fixture-id',
        name: 'DSDebug Parity Core',
        published: true,
        suspended: false,
    },
];

test('parity runner resolves exact ids and rejects ambiguous names', () => {
    assert.equal(
        resolveParityDefinition(definitions, 'fixture-id').name,
        'DSDebug Parity Core'
    );
    assert.throws(
        () =>
            resolveParityDefinition(
                [...definitions, { ...definitions[0], definitionUid: 'two' }],
                'DSDebug Parity Core'
            ),
        /ambiguous/
    );
});

test('parity runner accepts only explicit safe parity fixtures', () => {
    const result = validateParityScenario(
        {
            format: 'dsdebug.clm-parity-scenario',
            version: 1,
            safe: true,
            definitionUid: 'fixture-id',
            timeoutMs: 999999,
        },
        definitions
    );
    assert.equal(result.timeoutMs, 120000);
    assert.equal(result.expectedStatus, '');
    assert.deepEqual(result.inputs, {
        documents: [],
        params: '',
    });
    assert.throws(
        () =>
            validateParityScenario(
                {
                    format: 'dsdebug.clm-parity-scenario',
                    version: 1,
                    safe: false,
                    definitionUid: 'fixture-id',
                },
                definitions
            ),
        /safe to true/
    );
});

test('parity runner normalizes the CLM LoadInstances envelope', () => {
    assert.deepEqual(
        normalizeWorkflowInstances({
            data: JSON.stringify({
                Instances: [
                    {
                        InstanceUid: 'run-id',
                        DefinitionUid: 'fixture-id',
                        Status: 'Completed',
                    },
                ],
            }),
        }),
        [
            {
                instanceUid: 'run-id',
                definitionUid: 'fixture-id',
                name: '',
                status: 'Completed',
                started: null,
                completed: null,
                monitorUrl: null,
            },
        ]
    );
});
