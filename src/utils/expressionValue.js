const DEFAULT_RETURN_TYPE = 'System.Object';

export const createExpressionPayload = (value = {}) => ({
    code: '',
    returnType: DEFAULT_RETURN_TYPE,
    additionalCode: '',
    ...(value && typeof value === 'object' ? value : {}),
});

export const normalizeExpressionPayload = (value) =>
    createExpressionPayload(value?.type === 'Expression' ? value.value : value);

export const replaceExpressionCode = (value, code) => ({
    ...normalizeExpressionPayload(value),
    code,
});

export const validateExpressionPayload = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return 'Expression JSON must be an object.';
    }
    if (typeof value.code !== 'string') {
        return "Expression JSON must contain a string 'code' property.";
    }
    if (
        Object.hasOwn(value, 'returnType') &&
        typeof value.returnType !== 'string'
    ) {
        return "Expression 'returnType' must be a string.";
    }
    if (
        Object.hasOwn(value, 'additionalCode') &&
        typeof value.additionalCode !== 'string'
    ) {
        return "Expression 'additionalCode' must be a string.";
    }
    return null;
};

export const expressionSystemValues = [
    {
        label: 'Random GUID',
        value: 'System.guid',
    },
    {
        label: 'Workflow Instance Uid',
        value: 'System.uid',
    },
    {
        label: 'UTC Date',
        value: 'System.utcdate',
    },
    {
        label: 'UTC Time',
        value: 'System.utctime',
    },
    {
        label: 'Account Time Zone',
        value: 'System.timezone',
    },
    {
        label: 'Scope Uid',
        value: 'System.scopeuid',
    },
];

