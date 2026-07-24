const directGuidSources = new Set([
    'user',
    'contact',
    'group',
    'queue',
    'taskGroup',
]);

export const getChooserSource = (item, control) => {
    if (
        control.sources.includes('default') &&
        ['Email', 'Phone'].includes(item?.type) &&
        readChooserValue(item) === ''
    ) {
        return 'default';
    }
    if (item?.type === 'Variable') return 'variable';
    if (item?.type === 'User') return 'user';
    if (item?.type === 'Contact') return 'contact';
    if (item?.type === 'Group') return 'group';
    if (item?.type === 'Queue') return 'queue';
    if (item?.type === 'Email') return 'email';
    if (item?.type === 'Phone') return 'phone';
    if (
        item?.type === 'Guid' &&
        control.chooserKind === 'taskGroup'
    ) {
        return 'taskGroup';
    }
    if (item?.type === 'String') {
        return control.sources.includes('path') ? 'path' : 'preserved';
    }
    return 'preserved';
};

export const readChooserValue = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'object') return String(value);
    if (Object.hasOwn(value, 'value')) {
        return readChooserValue(value.value);
    }
    return '';
};

export const createChooserReference = (
    source,
    value,
    variableType = 'String'
) => {
    if (source === 'default') {
        return {
            type: 'Email',
            value: { type: 'String', value: '' },
        };
    }
    if (source === 'variable') {
        return {
            type: 'Variable',
            value: { type: variableType, value },
        };
    }
    if (source === 'taskGroup') return { type: 'Guid', value };
    if (source === 'email') {
        return {
            type: 'Email',
            value: { type: 'String', value },
        };
    }
    if (source === 'phone') {
        return {
            type: 'Phone',
            value: { type: 'Number', value },
        };
    }
    if (directGuidSources.has(source)) {
        const referenceType = {
            user: 'User',
            contact: 'Contact',
            group: 'Group',
            queue: 'Queue',
        }[source];
        return {
            type: referenceType,
            value: { type: 'Guid', value },
        };
    }
    return { type: 'String', value };
};

export const sourceUsesGuid = (source) =>
    directGuidSources.has(source);
