import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createESignatureDocument,
    getESignatureDocumentSelection,
    isESignatureDocumentComplete,
    setESignatureDocumentSelection,
    setESignatureDocumentTemplates,
} from '../src/utils/eSignatureDocumentValue.js';

test('eSignature documents use the official nested wrapper shape', () => {
    const item = createESignatureDocument();
    assert.deepEqual(item, {
        type: 'ESignatureDocument',
        value: {
            document: { type: 'Document', value: [] },
            esignatureTemplates: {
                type: 'ESignatureTemplates',
                value: [],
            },
        },
    });
    assert.equal(isESignatureDocumentComplete(item), false);
});

test('eSignature document edits preserve imported sibling properties', () => {
    const imported = {
        ...createESignatureDocument(),
        extension: { preserved: true },
    };
    const selected = setESignatureDocumentSelection(imported, {
        type: 'String',
        value: '/Contracts/Test.docx',
    });
    const configured = setESignatureDocumentTemplates(selected, [
        {
            type: 'ESignatureTemplate',
            value: {
                type: 'Id',
                value: { type: 'String', value: 'template-id' },
            },
        },
    ]);
    assert.deepEqual(getESignatureDocumentSelection(configured), {
        type: 'String',
        value: '/Contracts/Test.docx',
    });
    assert.equal(isESignatureDocumentComplete(configured), true);
    assert.deepEqual(configured.extension, { preserved: true });
});
