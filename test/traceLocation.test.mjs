import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTraceLocation } from '../src/utils/traceLocation.js';

test('trace locations use CLM editor labels and one-based list positions', () => {
    for (const [activityName, path, expected] of [
        ['SendEmailActivity', 'to.value.0.value.value', 'To [1]'],
        ['SendEmailActivity', 'bcclink.value.1.value.value', 'Bcc [2]'],
        ['UpdateVariableActivity', 'variableUpdates.value.2.variableToConfigure.value.value', 'Variable Updates [3] › Variable'],
        ['UpdateVariableActivity', 'variableUpdates.value.2.variableValue.value.value', 'Variable Updates [3] › Value'],
        ['UpdateDocumentMetadataActivity', 'metadata.value.2.variableValue.value.value', 'Metadata Values [3] › New Variable Value'],
        ['ReviewAndSendForSignatureActivity', 'esignatureRecipients.value.0.value.recipient.value.value', 'To [1] › Recipient'],
        ['StartActivity', 'definedVariables.value.4.value.path', 'Variables [5] › Source path'],
    ]) {
        assert.equal(formatTraceLocation({ activityName, path }), expected);
    }
});

test('expression locations distinguish the expression and system functions and retain line/column', () => {
    const reference = { activityName: 'SendEmailActivity', source: 'expression', line: 3, column: 8 };
    assert.equal(formatTraceLocation({ ...reference, path: 'subject.value.code' }), 'Subject › Expression · Line 3, column 8');
    assert.equal(formatTraceLocation({ ...reference, path: 'subject.value.additionalCode' }), 'Subject › System Function(s) · Line 3, column 8');
    assert.equal(formatTraceLocation({ ...reference, path: 'subject.value' }), 'Subject › Expression · Line 3, column 8');
});

test('unknown fields retain their nesting and indices without depending on a known activity', () => {
    assert.equal(formatTraceLocation({ activityName: 'FutureActivity', path: 'customXML.value.0.rows.2.emailAddress.value' }),
        'Custom XML [1] › Rows [3] › Email Address');
    assert.equal(formatTraceLocation({ activityName: '__proto__', path: 'toString.value' }), 'To String');
    assert.equal(formatTraceLocation({ activityName: 'SendEmailActivity', path: 'futureField.value' }), 'Future Field');
    assert.equal(formatTraceLocation({ path: '' }), '');
});
