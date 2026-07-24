export const readBooleanFieldValue = (value, boolValues) => {
    if (boolValues) return value === boolValues[0];
    return value === true || value === 'true';
};

export const serializeBooleanFieldValue = (
    checked,
    { boolValues, wrapperType } = {}
) => {
    if (boolValues) return checked ? boolValues[0] : boolValues[1];
    if (wrapperType === 'String') return checked ? 'true' : 'false';
    return checked;
};
