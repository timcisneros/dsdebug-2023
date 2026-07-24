import assert from 'node:assert/strict';
import test from 'node:test';

import {
    appendConditionItem,
    getAllowedConditionOperatorValues,
    removeConditionItem,
    validateConditionGroup,
    validateDecisions,
} from '../src/utils/conditionValue.js';

test('condition operators follow the official operand type restrictions', () => {
    assert.equal(
        getAllowedConditionOperatorValues({
            type: 'Variable',
            value: { type: 'String', value: 'Name' },
        }).includes('beginswith'),
        true
    );
    assert.equal(
        getAllowedConditionOperatorValues({
            type: 'Variable',
            value: { type: 'Number', value: 'Count' },
        }).includes('beginswith'),
        false
    );
    assert.equal(
        getAllowedConditionOperatorValues({
            type: 'Variable',
            value: { type: 'Date', value: 'Due' },
        }).includes('lastxdays'),
        true
    );
});

test('condition validation requires the same operands and operators the CLM modal requires', () => {
    assert.deepEqual(
        validateConditionGroup({
            conditions: [
                {
                    leftOperand: {
                        type: 'Variable',
                        value: {
                            type: 'String',
                            value: 'Name',
                        },
                    },
                    comparisonOperator: 'containsdata',
                },
            ],
        }),
        []
    );
    assert.deepEqual(
        validateConditionGroup({
            conditions: [
                {
                    leftOperand: {
                        type: 'Variable',
                        value: {
                            type: 'Number',
                            value: 'Count',
                        },
                    },
                    comparisonOperator: 'beginswith',
                },
            ],
        }),
        [
            'Condition 1: comparison operator is not valid for the left operand.',
            'Condition 1: right operand is required.',
        ]
    );
});

test('decision validation includes output and nested condition requirements', () => {
    assert.deepEqual(
        validateDecisions({
            decisions: [
                {
                    output: {
                        type: 'Output',
                        value: { name: '' },
                    },
                    condition: { conditions: [{}] },
                },
            ],
            elseOutput: {
                type: 'Output',
                value: { name: '' },
            },
        }),
        [
            'Decision 1: output name is required.',
            'Decision 1 condition 1: left operand is required.',
            'Decision 1 condition 1: comparison operator is required.',
            'Else output name is required.',
        ]
    );
});

test('logical operators are serialized on the preceding condition', () => {
    const first = { guid: 'one' };
    const second = { guid: 'two' };
    assert.deepEqual(appendConditionItem([first], second), [
        { guid: 'one', logicalOperator: 'and' },
        { guid: 'two' },
    ]);
    assert.deepEqual(
        removeConditionItem(
            [
                { guid: 'one', logicalOperator: 'or' },
                { guid: 'two', logicalOperator: 'and' },
                { guid: 'three' },
            ],
            2
        ),
        [
            { guid: 'one', logicalOperator: 'or' },
            { guid: 'two' },
        ]
    );
});
