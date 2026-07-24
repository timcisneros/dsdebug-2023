export const hasRequiredValue = (value) => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) {
        return value.length > 0 && value.some(hasRequiredValue);
    }
    if (typeof value === 'object') {
        if (typeof value.code === 'string') {
            return value.code.trim().length > 0;
        }
        if (Object.hasOwn(value, 'value')) {
            return hasRequiredValue(value.value);
        }
        return Object.values(value).some(hasRequiredValue);
    }
    return true;
};

export const hasFieldValue = (field, value) => {
    if (field.config.control?.kind === 'esignatureRecipients') {
        return (
            Array.isArray(value) &&
            value.length > 0 &&
            value.every((recipient) =>
                hasRequiredValue(recipient?.value?.recipient)
            )
        );
    }
    if (field.config.control?.kind === 'childWorkflow') {
        return hasRequiredValue(value?.name);
    }
    return hasRequiredValue(value);
};
