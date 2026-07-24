const serializedTypeByDisplayType = {
    Actor: 'User',
    CustomXml: 'Xml',
    Date: 'Date',
    Document: 'Xml',
    Folder: 'Xml',
    IdList: 'IdList',
    Iterator: 'Iterator',
    Number: 'Number',
    System: 'System',
    Text: 'String',
    Content: 'Content',
};

export const getVariableSerializedType = (displayType) =>
    serializedTypeByDisplayType[displayType] || 'String';

export const appendSchemaPath = (path, name, nodeType) =>
    path
        ? `${path}.${nodeType === 'attribute' ? '!' : ''}${name}`
        : name;

const flattenNodes = (nodes, variable, path, results) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
        const nodePath = appendSchemaPath(
            path,
            node.name || '',
            node.type
        );
        if (node.name) {
            results.push({
                label: nodePath,
                value: nodePath,
                type: getVariableSerializedType(
                    variable.value.displayType
                ),
                variable,
                schemaNode: true,
            });
        }
        flattenNodes(node.nodes, variable, nodePath, results);
    }
};

export const flattenVariableSelections = (
    variables,
    { includeRoots = true, schemaOnly = false } = {}
) => {
    const results = [];
    for (const variable of Array.isArray(variables)
        ? variables
        : []) {
        const name = variable?.value?.name;
        if (!name) continue;
        if (includeRoots && !schemaOnly) {
            results.push({
                label:
                    variable.value.displayName || name,
                value: name,
                type: getVariableSerializedType(
                    variable.value.displayType
                ),
                variable,
                schemaNode: false,
            });
        }
        flattenNodes(
            variable.value.schema?.nodes,
            variable,
            name,
            results
        );
    }
    return results;
};

export const createSchemaVariableReference = (selection) => ({
    type: 'Variable',
    value: {
        type: selection?.type || 'String',
        value: selection?.value || '',
    },
});
