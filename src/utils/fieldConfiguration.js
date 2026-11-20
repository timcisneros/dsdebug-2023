import { updateValueAtPath } from './nodeDraft.js';
import { createExpressionPayload } from './expressionValue.js';
import { getUnsetClmConditionalProperties } from './clmEditorContracts.js';

export const getFieldProperty = (pathParts) => {
    const [scope, property, valueProperty] = pathParts;
    return scope === 'data' && property && valueProperty === 'value'
        ? property
        : null;
};

export const createSerializedField = (schemaType, value) => ({
    type: schemaType,
    value,
});

export const synchronizeConditionalFields = (
    node,
    changedProperties = new Set()
) => {
    if (!node?.data || changedProperties.size === 0) return node;

    const nextData = { ...node.data };
    let changed = false;

    const remove = (...properties) => {
        for (const property of properties) {
            if (!Object.hasOwn(nextData, property)) continue;
            delete nextData[property];
            changed = true;
        }
    };
    const add = (property, wrapper) => {
        if (Object.hasOwn(nextData, property)) return;
        nextData[property] = wrapper;
        changed = true;
    };

    if (
        node.data.activityName === 'WaitForSignatureActivity' &&
        changedProperties.has('waitType')
    ) {
        if (nextData.waitType?.value === 'envelopeId') {
            remove('sender', 'document');
            add('envelopeId', { type: 'Variable' });
        } else if (nextData.waitType?.value === 'document') {
            remove('envelopeId');
            add('sender', { type: 'Participant', value: [] });
            add('document', { type: 'Document', value: [] });
        }
    }

    if (changedProperties.has('compareVersion')) {
        if (nextData.compareVersion?.value === true) {
            add('compareType', {
                type: 'String',
                value: 'Previous',
            });
        } else {
            remove('compareType');
        }
    }

    if (changedProperties.has('addCustomAction')) {
        if (nextData.addCustomAction?.value === true) {
            add('customActionButtonLabel', {
                type: 'String',
                value: '',
            });
            add('customActionButtonURL', {
                type: 'String',
                value: '',
            });
            add('customActionButtonMode', {
                type: 'String',
                value: 'NewWindow',
            });
        } else {
            remove(
                'customActionButtonLabel',
                'customActionButtonURL',
                'customActionButtonMode'
            );
        }
    }

    if (
        node.data.activityName === 'CopyMoveDocumentActivity' &&
        changedProperties.has('action')
    ) {
        if (nextData.action?.value === 'copy') {
            add('includeAttributes', {
                type: 'Bool',
                value: false,
            });
            add('saveAsPdf', { type: 'Bool', value: false });
        } else {
            remove('includeAttributes', 'saveAsPdf', 'includeComments');
        }
    }
    if (
        node.data.activityName === 'CopyMoveDocumentActivity' &&
        changedProperties.has('saveAsPdf')
    ) {
        if (nextData.saveAsPdf?.value === true) {
            add('includeComments', { type: 'Bool', value: false });
        } else {
            remove('includeComments');
        }
    }

    if (
        [
            'CompareDocumentVersionsActivity',
            'CompareDocumentsActivity',
        ].includes(node.data.activityName) &&
        changedProperties.has('resultDocumentTypeProperty')
    ) {
        if (
            nextData.resultDocumentTypeProperty?.value ===
            'New Document'
        ) {
            add('resultDocumentNameProperty', {
                type: 'String',
                value: '',
            });
            add('resultDocumentFolderProperty', {
                type: 'Folder',
                value: [],
            });
        } else {
            remove(
                'resultDocumentNameProperty',
                'resultDocumentFolderProperty'
            );
        }
    }

    for (const property of getUnsetClmConditionalProperties(
        { ...node, data: nextData },
        changedProperties
    )) {
        remove(property);
    }

    return changed ? { ...node, data: nextData } : node;
};

export const updateConfiguredField = (node, field, nextValue) => {
    const property = getFieldProperty(field.pathParts);
    const serializedField = property
        ? node.data?.[property]
        : undefined;
    if (
        property &&
        nextValue === undefined &&
        (serializedField === undefined ||
            serializedField === null ||
            typeof serializedField !== 'object' ||
            !Object.hasOwn(serializedField, 'value'))
    ) {
        return node;
    }
    if (
        property &&
        serializedField === undefined &&
        field.config.schemaType
    ) {
        return synchronizeConditionalFields(
            updateValueAtPath(node, ['data', property], {
                type: field.config.schemaType,
                value: nextValue,
            }),
            new Set([property])
        );
    }

    return synchronizeConditionalFields(
        updateValueAtPath(node, field.pathParts, nextValue),
        property ? new Set([property]) : new Set()
    );
};

export const createFieldDraft = (node, pathParts, nextValue, schemaType) => {
    const property = getFieldProperty(pathParts);
    if (property && node.data?.[property] === undefined && schemaType) {
        return [
            `data.${property}`,
            createSerializedField(schemaType, nextValue),
        ];
    }

    return [pathParts.join('.'), nextValue];
};

export const coerceFieldInputValue = (
    rawValue,
    config,
    currentValue = ''
) => {
    if (config.type !== 'Number' || rawValue === '') return rawValue;
    if (!['Number', 'Percentage'].includes(config.schemaType)) {
        return rawValue;
    }
    const numberValue = Number(rawValue);
    return Number.isFinite(numberValue) ? numberValue : currentValue;
};

export const getSerializedField = (node, field) => {
    const property = getFieldProperty(field.pathParts);
    return property ? node.data?.[property] : undefined;
};

export const replaceSerializedField = (
    node,
    field,
    type,
    value
) => {
    const property = getFieldProperty(field.pathParts);
    if (!property) return node;
    return synchronizeConditionalFields(
        updateValueAtPath(node, ['data', property], {
            ...(node.data?.[property] || {}),
            type,
            value,
        }),
        new Set([property])
    );
};

export const createExpressionValue = createExpressionPayload;

export const getCellFieldPath = (path) => path.replace(/^data\./, '');

export const resolveNodeFieldConfig = (fields, requestedField) => {
    const matchPaths = (path, getPath) => {
        const exactMatches = fields.filter((field) => getPath(field) === path);
        if (exactMatches.length) return exactMatches;
        const foldedPath = path.toLowerCase();
        return fields.filter(
            (field) => getPath(field)?.toLowerCase() === foldedPath
        );
    };

    const findMatches = (path) => {
        const fullPathMatches = matchPaths(
            path,
            (field) => getCellFieldPath(field.path)
        );
        if (fullPathMatches.length) return fullPathMatches;
        return matchPaths(
            path,
            (field) =>
                field.pathParts?.length === 3 &&
                field.pathParts[0] === 'data' &&
                field.pathParts[2] === 'value'
                    ? field.pathParts[1]
                    : undefined
        );
    };

    const path = String(requestedField);
    let matches = findMatches(path);
    if (matches.length === 0 && /^data\./i.test(path)) {
        matches = findMatches(path.slice('data.'.length));
    }
    if (matches.length === 1) {
        return { ok: true, value: matches[0] };
    }

    return {
        ok: false,
        error:
            matches.length > 1
                ? `Field '${requestedField}' is ambiguous; use the exact spelling of its full path.`
                : `Field '${requestedField}' is not configured for this node.`,
    };
};

const parseFieldJson = (rawValue) => {
    try {
        return { ok: true, value: JSON.parse(rawValue) };
    } catch {
        return { ok: false, error: 'The field value must be valid JSON.' };
    }
};

const getConfiguredValueError = (field, value) => {
    const config = field.config ?? {};
    if (config.serialization?.cardinality === 'many') {
        return Array.isArray(value)
            ? null
            : 'This field requires a JSON array.';
    }

    const expectedType = {
        Bool: 'boolean',
        Date: 'string',
        Number: 'number',
        Percentage: 'number',
        String: 'string',
        Time: 'string',
        Url: 'string',
    }[config.schemaType];
    if (!expectedType || typeof value === expectedType) return null;
    return `This ${config.schemaType} field requires a JSON ${expectedType}.`;
};

export const applyNodeFieldChange = ({
    field,
    mode,
    node,
    rawValue,
}) => {
    if (field.pathParts?.length !== 3) {
        return {
            ok: false,
            error: 'Only a top-level serialized field can be configured.',
        };
    }
    const serializedField = getSerializedField(node, field);

    if (mode === 'unset') {
        if (getFieldProperty(field.pathParts) === null) {
            return {
                ok: false,
                error: 'Only a top-level serialized field can be unset.',
            };
        }
        if (
            field.config?.required ||
            field.config?.serialization?.presence !== 'optional'
        ) {
            return {
                ok: false,
                error: 'Only optional configured fields can be unset.',
            };
        }

        const property = getFieldProperty(field.pathParts);
        if (!Object.hasOwn(node.data ?? {}, property)) {
            return { ok: true, value: node, unchanged: true };
        }
        const nextData = { ...node.data };
        delete nextData[property];
        return { ok: true, value: { ...node, data: nextData } };
    }

    const parsedValue = parseFieldJson(rawValue);
    if (!parsedValue.ok) return parsedValue;

    if (mode === 'expression') {
        if (
            field.config?.control?.expression !== true &&
            serializedField?.type !== 'Expression'
        ) {
            return {
                ok: false,
                error: 'This field does not support expression mode.',
            };
        }
        if (
            parsedValue.value === null ||
            Array.isArray(parsedValue.value) ||
            typeof parsedValue.value !== 'object' ||
            typeof parsedValue.value.code !== 'string'
        ) {
            return {
                ok: false,
                error: "Expression JSON must be an object containing a string 'code' property.",
            };
        }
        if (
            (Object.hasOwn(parsedValue.value, 'returnType') &&
                typeof parsedValue.value.returnType !== 'string') ||
            (Object.hasOwn(parsedValue.value, 'additionalCode') &&
                typeof parsedValue.value.additionalCode !== 'string')
        ) {
            return {
                ok: false,
                error: "Expression 'returnType' and 'additionalCode' values must be strings.",
            };
        }
        const existingExpressionValue =
            serializedField?.type === 'Expression' &&
            serializedField.value &&
            typeof serializedField.value === 'object'
                ? serializedField.value
                : {};
        return {
            ok: true,
            value: replaceSerializedField(
                node,
                field,
                'Expression',
                {
                    ...createExpressionValue(),
                    ...existingExpressionValue,
                    ...parsedValue.value,
                }
            ),
        };
    }

    if (mode !== 'set') {
        return { ok: false, error: `Unknown field action '${mode}'.` };
    }
    if (!field.config?.schemaType || field.config.schemaType === 'Expression') {
        return {
            ok: false,
            error: 'No literal schema is available for this field.',
        };
    }
    const valueError = getConfiguredValueError(field, parsedValue.value);
    if (valueError) return { ok: false, error: valueError };

    const updatedNode =
        serializedField?.type === 'Expression'
            ? replaceSerializedField(
                  node,
                  field,
                  field.config.schemaType,
                  parsedValue.value
              )
            : updateConfiguredField(node, field, parsedValue.value);
    return { ok: true, value: updatedNode };
};

export const getNodeFieldCommandCandidates = ({
    fields,
    mode,
    node,
}) =>
    fields
        .filter((field) => {
            if (field.pathParts?.length !== 3) return false;
            const serializedField = getSerializedField(node, field);
            if (mode === 'expression') {
                return (
                    field.config?.control?.expression === true ||
                    serializedField?.type === 'Expression'
                );
            }
            if (mode === 'unset') {
                return (
                    !field.config?.required &&
                    field.config?.serialization?.presence === 'optional'
                );
            }
            return (
                mode === 'set' &&
                field.config?.schemaType &&
                field.config.schemaType !== 'Expression'
            );
        })
        .map((field) => getCellFieldPath(field.path));
