// CLM's display types differ from the serialized property types. Keep unknown
// types intact so a newer export remains inspectable without pretending support.
const displayTypes = {
    String: 'Text', User: 'Actor', Xml: 'XML',
    Date: 'Date', Number: 'Number', Iterator: 'Iterator',
    IdList: 'IdList', System: 'System', Content: 'Content',
    Document: 'Document', Folder: 'Folder',
};

export const knownClmVariableTypes = new Set([
    'Text', 'Number', 'Date', 'Actor', 'Document', 'Folder', 'CustomXml',
    'IdList', 'Iterator', 'System', 'Content', 'XML',
]);

export const describeClmVariable = (declaration) => {
    const value = declaration.value;
    const serializedType = typeof declaration.type === 'string' && declaration.type ? declaration.type : null;
    const type = typeof value.displayType === 'string' && value.displayType
        ? value.displayType
        : Object.hasOwn(displayTypes, serializedType) ? displayTypes[serializedType] : serializedType || 'Unknown';
    return {
        type,
        serializedType,
        origin: value.isContent === true ? 'incoming'
            : type === 'System' ? 'system'
                : value.preDefined === true ? 'built-in' : 'workflow',
        valueEditable: typeof value.editableValue === 'boolean' ? value.editableValue : null,
        isLocal: typeof value.isLocal === 'boolean' ? value.isLocal : null,
    };
};
