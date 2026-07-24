import assert from 'node:assert/strict';
import test from 'node:test';

import {
    readBooleanFieldValue,
    serializeBooleanFieldValue,
} from '../src/utils/booleanFieldValue.js';

test('boolean controls preserve legacy SpringCM String wrappers', () => {
    assert.equal(readBooleanFieldValue('true'), true);
    assert.equal(readBooleanFieldValue('false'), false);
    assert.equal(
        serializeBooleanFieldValue(false, {
            wrapperType: 'String',
        }),
        'false'
    );
    assert.equal(
        serializeBooleanFieldValue(true, {
            wrapperType: 'String',
        }),
        'true'
    );
});

test('boolean controls retain native booleans for Bool wrappers', () => {
    assert.equal(readBooleanFieldValue(true), true);
    assert.equal(
        serializeBooleanFieldValue(false, {
            wrapperType: 'Bool',
        }),
        false
    );
});

test('custom SpringCM boolean values take precedence over wrapper defaults', () => {
    const boolValues = ['Business Hour', ''];
    assert.equal(
        readBooleanFieldValue('Business Hour', boolValues),
        true
    );
    assert.equal(
        serializeBooleanFieldValue(false, {
            boolValues,
            wrapperType: 'String',
        }),
        ''
    );
});
