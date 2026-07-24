export const createESignatureDocument = () => ({
    type: 'ESignatureDocument',
    value: {
        document: {
            type: 'Document',
            value: [],
        },
        esignatureTemplates: {
            type: 'ESignatureTemplates',
            value: [],
        },
    },
});

export const getESignatureDocumentSelection = (item) =>
    item?.value?.document?.value?.[0] ?? null;

export const setESignatureDocumentSelection = (item, selection) => ({
    ...item,
    value: {
        ...(item?.value || {}),
        document: {
            ...(item?.value?.document || { type: 'Document' }),
            value: selection ? [selection] : [],
        },
    },
});

export const setESignatureDocumentTemplates = (item, templates) => ({
    ...item,
    value: {
        ...(item?.value || {}),
        esignatureTemplates: {
            ...(item?.value?.esignatureTemplates || {
                type: 'ESignatureTemplates',
            }),
            value: templates,
        },
    },
});

export const isESignatureDocumentComplete = (item) => {
    const selection = getESignatureDocumentSelection(item);
    if (!selection) return false;
    if (selection.type === 'Variable') {
        return Boolean(selection.value?.value);
    }
    return Boolean(selection.value);
};
