import { createExpressionPayload } from './expressionValue.js';

export const readTypedValue = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'object') return String(value);
    if (typeof value.code === 'string') return value.code;
    if (Object.hasOwn(value, 'value')) {
        return readTypedValue(value.value);
    }
    return '';
};

export const replaceTypedValue = (currentValue, nextValue) => {
    if (
        currentValue &&
        typeof currentValue === 'object' &&
        typeof currentValue.code === 'string'
    ) {
        return { ...currentValue, code: nextValue };
    }
    if (
        currentValue &&
        typeof currentValue === 'object' &&
        Object.hasOwn(currentValue, 'value')
    ) {
        return {
            ...currentValue,
            value: replaceTypedValue(currentValue.value, nextValue),
        };
    }
    return nextValue;
};

export const createExpressionTypedValue = () => ({
    type: 'Expression',
    value: createExpressionPayload(),
});

export const createVariableSelection = (
    currentValue,
    variable
) => ({
    ...(currentValue || {}),
    type: 'Variable',
    value: {
        ...(currentValue?.value || {}),
        type: variable.type,
        value: variable.value.name,
    },
});
