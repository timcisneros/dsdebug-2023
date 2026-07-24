const getItemKey = (item) => JSON.stringify(item);

export const collectTypedReferenceItems = (data, schemaType) => {
    const references = new Map();
    const visit = (value) => {
        if (!value || typeof value !== 'object') return;
        if (
            value.type === schemaType &&
            value.value !== undefined
        ) {
            const items = Array.isArray(value.value)
                ? value.value
                : [value.value];
            for (const item of items) {
                references.set(getItemKey(item), item);
            }
        }
        for (const child of Object.values(value)) visit(child);
    };
    visit(data);
    return [...references.values()];
};

export const collectDocumentAttributeItems = (data) => {
    const references = new Map();
    const visit = (value) => {
        if (!value || typeof value !== 'object') return;
        if (
            value.type === 'DocumentAttribute' &&
            Array.isArray(value.value?.values)
        ) {
            for (const item of value.value.values) {
                references.set(getItemKey(item), item);
            }
        }
        for (const child of Object.values(value)) visit(child);
    };
    visit(data);
    return [...references.values()];
};

export const getTenantReferenceLabel = (item) => {
    const visit = (value) => {
        if (value === null || value === undefined) return '';
        if (typeof value === 'string' || typeof value === 'number') {
            return String(value);
        }
        if (Array.isArray(value)) {
            for (const child of value) {
                const label = visit(child);
                if (label) return label;
            }
            return '';
        }
        if (typeof value === 'object') {
            for (const property of [
                'displayName',
                'name',
                'title',
                'id',
                'guid',
                'value',
            ]) {
                if (!Object.hasOwn(value, property)) continue;
                const label = visit(value[property]);
                if (label) return label;
            }
        }
        return '';
    };

    return visit(item) || item?.type || 'Imported selection';
};

export const isSameTenantReference = (left, right) =>
    getItemKey(left) === getItemKey(right);

const requireCatalogString = (item, property, kind) => {
    const value = item?.[property];
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error(
            `${kind} catalog items require a non-empty ${property}.`
        );
    }
    return value;
};

/**
 * Converts authenticated tenant catalog rows into the exact inner
 * PropertyObject stored in the corresponding workflow field. The outer
 * field wrapper is deliberately managed by updateConfiguredField so an
 * imported workflow retains its original object structure.
 */
export const createTenantReference = (kind, item) => {
    switch (kind) {
        case 'document':
        case 'folder':
        case 'taskGroup':
        case 'group':
            return {
                type: 'Guid',
                value: requireCatalogString(item, 'Uid', kind),
            };
        case 'participant': {
            const type = String(item?.Type || '');
            const referenceType = {
                guest: 'User',
                'limited-subscriber': 'User',
                'full-subscriber': 'User',
                'user-admin': 'User',
                'super-admin': 'User',
                contact: 'Contact',
                'distribution-group': 'Group',
                'security-group': 'Group',
            }[type];
            if (!referenceType) {
                throw new Error(
                    `Unsupported official participant type: ${type || 'empty'}.`
                );
            }
            return {
                type: referenceType,
                value: {
                    type: 'Guid',
                    value: requireCatalogString(
                        item,
                        'Uid',
                        kind
                    ),
                },
            };
        }
        case 'form':
        case 'docLauncherForm':
            return {
                type: 'Guid',
                value: requireCatalogString(item, 'Uid', kind),
            };
        case 'metadataGroup':
            return {
                type: 'String',
                value: requireCatalogString(
                    item,
                    'DelocalizedName',
                    kind
                ),
            };
        case 'metadataField':
            return {
                type: 'MetadataField',
                value: [
                    {
                        type: 'Object',
                        value: {
                            name: requireCatalogString(
                                item,
                                'Name',
                                kind
                            ),
                            groupName: requireCatalogString(
                                item,
                                'GroupName',
                                kind
                            ),
                            setName: item?.SetName ?? null,
                        },
                    },
                ],
            };
        case 'workflow': {
            const reference = {
                name: requireCatalogString(item, 'Name', kind),
            };
            if (
                item?.VersionNumber !== null &&
                item?.VersionNumber !== undefined &&
                String(item.VersionNumber) !== ''
            ) {
                reference.version = String(item.VersionNumber);
            }
            return reference;
        }
        case 'workflowVariable':
            return {
                type: 'Definition',
                value: {
                    name: requireCatalogString(
                        item,
                        'Name',
                        kind
                    ),
                    version: String(item.VersionNumber),
                    variable: {
                        type: requireCatalogString(
                            item,
                            'VariableType',
                            kind
                        ),
                        value: requireCatalogString(
                            item,
                            'VariableName',
                            kind
                        ),
                    },
                },
            };
        case 'esignatureTemplate':
            return {
                type: 'ESignatureTemplate',
                value: {
                    type: 'Id',
                    value: {
                        type: 'String',
                        value: requireCatalogString(
                            item,
                            'Id',
                            kind
                        ),
                    },
                },
            };
        case 'documentAttribute': {
            const source = {
                0: 'Unknown',
                1: 'CustomAttributes',
                2: 'StandardAttributes',
            }[Number(item?.SourceType)];
            const fieldType = {
                1: 'Field',
                2: 'Set',
            }[Number(item?.MetadataType)];
            if (!source || !fieldType) {
                throw new Error(
                    'documentAttribute catalog items require verified source and metadata types.'
                );
            }
            return {
                type: source,
                value: {
                    name: requireCatalogString(
                        item,
                        'Name',
                        kind
                    ),
                    groupName: requireCatalogString(
                        item,
                        'GroupName',
                        kind
                    ),
                    fieldType,
                },
                options: {
                    valueConstraint: 'Optional',
                },
            };
        }
        default:
            throw new Error(
                `No verified tenant reference mapping exists for ${kind}.`
            );
    }
};
