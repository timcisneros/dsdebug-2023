import { createTenantReference } from '../utils/tenantReferenceCatalog.js';

const browserCatalogs = {
    document: {
        runtimeNodeType: 2,
        label: 'Label',
    },
    folder: {
        runtimeNodeType: 1,
        label: 'Label',
    },
    participant: {
        runtimeContactChooser: 'Contacts',
        label: 'Label',
    },
    group: {
        runtimeContactChooser: 'ContactsOnlyGroups',
        label: 'Label',
    },
    taskGroup: {
        property: 'WorkerPools',
        label: 'Name',
    },
    form: {
        property: 'Forms',
        label: 'Name',
    },
    docLauncherForm: {
        property: 'DocLauncherForms',
        label: 'Name',
    },
    metadataGroup: {
        property: 'MetadataGroups',
        label: 'Name',
    },
    metadataField: {
        property: 'MetadataGroups',
        flattenMetadataFields: true,
        label: 'Label',
    },
    esignatureTemplate: {
        property: 'ElectronicSignatureTemplate',
        label: 'Name',
    },
    documentAttribute: {
        endpoint:
            '/atlas/Workflow/MetadataObjectChooser/GetMetadataObjects',
        label: 'Label',
    },
    workflow: {
        property: 'Definitions',
        flattenWorkflowDefinitions: true,
        label: 'Label',
    },
    workflowVariable: {
        property: 'Definitions',
        workflowVariables: true,
        label: 'Label',
    },
};

const isLocalDebugUrl = (url) =>
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '::1'].includes(url.hostname);

const withTimeout = (promise, milliseconds, message) =>
    Promise.race([
        promise,
        new Promise((_, reject) => {
            const timeout = setTimeout(
                () => reject(new Error(message)),
                milliseconds
            );
            timeout.unref?.();
        }),
    ]);

export const normalizeBrowserCatalogRows = (
    kind,
    rows,
    query = ''
) => {
    const catalog = browserCatalogs[kind];
    if (!catalog || !Array.isArray(rows)) return [];
    const normalizedQuery = query.trim().toLocaleLowerCase();

    return rows
        .filter((row) => {
            const label = row?.[catalog.label];
            return (
                typeof label === 'string' &&
                (!normalizedQuery ||
                    label
                        .toLocaleLowerCase()
                        .includes(normalizedQuery))
            );
        })
        .slice(0, 100)
        .map((row) => ({
            label: row[catalog.label],
            reference: createTenantReference(kind, row),
        }));
};

const connect = async (webSocketUrl, WebSocketImplementation) => {
    const socket = new WebSocketImplementation(webSocketUrl);
    let commandId = 0;
    const pending = new Map();

    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        if (!message.id) return;
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) {
            request.reject(new Error(message.error.message));
        } else {
            request.resolve(message.result);
        }
    });
    await withTimeout(
        new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', reject, { once: true });
        }),
        5000,
        'Timed out connecting to the authenticated CLM browser.'
    );

    return {
        socket,
        command: (method, params = {}) =>
            withTimeout(
                new Promise((resolve, reject) => {
                    const id = ++commandId;
                    pending.set(id, { resolve, reject });
                    socket.send(JSON.stringify({ id, method, params }));
                }),
                10000,
                `Timed out reading ${method} from the authenticated CLM browser.`
            ),
    };
};

export const fetchClmBrowserCatalog = async ({
    kind,
    query = '',
    debugUrl,
    fetchImplementation = fetch,
    WebSocketImplementation = WebSocket,
}) => {
    const catalog = browserCatalogs[kind];
    if (!catalog) {
        return { supported: false, items: [] };
    }

    const url = new URL(debugUrl);
    if (!isLocalDebugUrl(url)) {
        throw new Error(
            'DSDEBUG_CLM_CATALOG_BROWSER_URL must be a localhost HTTP URL.'
        );
    }
    const response = await fetchImplementation(
        new URL('/json/list', url),
        { signal: AbortSignal.timeout(5000) }
    );
    if (!response.ok) {
        throw new Error(
            `Unable to list authenticated browser tabs (${response.status}).`
        );
    }
    const targets = await response.json();
    const target = targets.find(
        (candidate) =>
            candidate.type === 'page' &&
            /^https:\/\/[^/]*springcm\.com\/atlas\/workflow\/designer/i.test(
                candidate.url
            ) &&
            candidate.webSocketDebuggerUrl
    );
    if (!target) {
        throw new Error(
            'Authenticated CLM designer tab not found. Keep the designer open and signed in.'
        );
    }

    const connection = await connect(
        target.webSocketDebuggerUrl,
        WebSocketImplementation
    );
    try {
        const evaluated = await connection.command(
            'Runtime.evaluate',
            {
                expression: `(async () => {
                    const element =
                        document.querySelector('[ng-controller]') ||
                        document.body;
                    const injector = angular.element(element).injector();
                    const designData =
                        injector.get('bootstrappedData')?.designData;
                    const endpoint =
                        ${JSON.stringify(catalog.endpoint || '')};
                    let rows;
                    if (${Boolean(catalog.runtimeNodeType)}) {
                        const handler =
                            new SpringCM.UI.Handler.NodeHandler(
                                Atlas.basePathSlash +
                                    'Documents/Controls/NodeChooser/GetNodes.ashx'
                            );
                        const nodeResult = await handler.search(
                            ${JSON.stringify(query)},
                            {
                                includeDocuments:
                                    ${catalog.runtimeNodeType === 2},
                                includeFolders:
                                    ${catalog.runtimeNodeType === 1},
                            },
                            'label--asc',
                            {
                                searchMode:
                                    ${JSON.stringify(query)}
                                        ? 'advanced'
                                        : 'folder',
                                includeDocuments:
                                    ${catalog.runtimeNodeType === 2},
                                includeFolders:
                                    ${catalog.runtimeNodeType === 1},
                                maxResults: 20,
                            }
                        );
                        rows = (nodeResult?.results || [])
                            .filter(
                                (item) =>
                                    Number(item.handlerNodeType) ===
                                    ${catalog.runtimeNodeType || 0}
                            )
                            .map((item) => ({
                                Uid: item.id,
                                Label: item.label,
                                Type: item.handlerNodeType,
                            }));
                    } else if (
                        ${Boolean(catalog.runtimeContactChooser)}
                    ) {
                        const chooserFactory =
                            injector.get('chooserFactory');
                        const modelService =
                            injector.get(
                                'workflowPropertiesModelService'
                            );
                        const chooser =
                            chooserFactory.getChooser(
                                designData.AccountId,
                                modelService.ChooserTypes[
                                    ${JSON.stringify(
                                        catalog.runtimeContactChooser || ''
                                    )}
                                ],
                                {},
                                {},
                                false
                            );
                        const contactResult =
                            await chooser.contactsHandler.search(
                                ${JSON.stringify(query)},
                                { type: [] },
                                'label--asc',
                                { maxResults: 20 }
                            );
                        rows = (
                            contactResult?.results || []
                        ).map((item) => ({
                            Uid: item.id,
                            Label: item.label,
                            Type: item.type,
                            EntityType: item.entityType,
                        }));
                    } else if (endpoint) {
                        const resource = performance
                            .getEntriesByType('resource')
                            .map((entry) => entry.name)
                            .find(
                                (raw) =>
                                    new URL(raw).pathname ===
                                    endpoint
                            );
                        if (!resource) {
                            throw new Error(
                                'Open the Document Attributes modal once to load its official catalog.'
                            );
                        }
                        const response = await fetch(resource, {
                            credentials: 'same-origin',
                            cache: 'no-store',
                        });
                        if (!response.ok) {
                            throw new Error(
                                'Metadata catalog returned ' +
                                    response.status +
                                    '.'
                            );
                        }
                        const payload = await response.json();
                        const flattened = [];
                        const add = (
                            node,
                            groupName,
                            sourceType
                        ) => {
                            if (
                                [1, 2].includes(
                                    Number(node?.Object?.Type)
                                )
                            ) {
                                flattened.push({
                                    Label:
                                        node.Object.LocalizedName,
                                    Name: node.Object.Name,
                                    GroupName: groupName,
                                    SourceType: sourceType,
                                    MetadataType:
                                        node.Object.Type,
                                });
                            }
                            for (const child of
                                node?.ChildAttributes || []) {
                                add(
                                    child,
                                    node.Object.LocalizedName,
                                    child.Type
                                );
                            }
                        };
                        for (const rootItem of
                            payload?.data?.Metadata || []) {
                            add(
                                rootItem,
                                String(rootItem.Type),
                                rootItem.Type
                            );
                        }
                        rows = flattened;
                    } else {
                        rows =
                            designData?.[
                                ${JSON.stringify(catalog.property)}
                            ];
                        if (
                            ${Boolean(catalog.flattenMetadataFields)}
                        ) {
                            rows = (rows || []).flatMap(
                                (group) =>
                                    (
                                        group.MetadataFields || []
                                    ).map((field) => ({
                                        Label:
                                            field.LocalizedName ||
                                            field.Name,
                                        Name: field.Name,
                                        GroupName:
                                            field.DelocalizedGroupName,
                                        SetName:
                                            field.SetName ?? null,
                                    }))
                            );
                        }
                        if (
                            ${Boolean(catalog.flattenWorkflowDefinitions)}
                        ) {
                            rows = (rows || []).map(
                                (definition) => ({
                                    Label:
                                        definition.Name +
                                        (definition.VersionNumber
                                            ? ' — V' +
                                              definition.VersionNumber
                                            : ''),
                                    Name: definition.Name,
                                    VersionNumber:
                                        definition.VersionNumber,
                                    VersionUid:
                                        definition.VersionUid,
                                    DefinitionUid:
                                        definition.DefinitionUid,
                                    IsPublished:
                                        definition.IsPublished,
                                })
                            );
                        }
                        if (
                            ${Boolean(catalog.workflowVariables)}
                        ) {
                            const definitions = (rows || [])
                                .filter(
                                    (definition) =>
                                        definition.VersionUid &&
                                        definition.DefinitionUid
                                )
                                .filter((definition) => {
                                    const query =
                                        ${JSON.stringify(query)}
                                            .trim()
                                            .toLowerCase();
                                    return (
                                        !query ||
                                        definition.Name
                                            .toLowerCase()
                                            .includes(query)
                                    );
                                });
                            const candidates =
                                definitions.length > 0
                                    ? definitions
                                    : (rows || []).filter(
                                          (definition) =>
                                              definition.VersionUid &&
                                              definition.DefinitionUid
                                      );
                            const workflowDataService =
                                injector.get(
                                    'workflowDataService'
                                );
                            const loaded = await Promise.all(
                                candidates
                                    .slice(0, 20)
                                    .map(async (definition) => {
                                        const response =
                                            await workflowDataService.loadVersion(
                                                definition.DefinitionUid,
                                                definition.VersionUid
                                            );
                                        if (
                                            !response?.success ||
                                            !response.designData
                                                ?.Definition
                                        ) {
                                            return [];
                                        }
                                        const parsed = JSON.parse(
                                            response.designData
                                                .Definition
                                        );
                                        const start = (
                                            parsed?.cells || []
                                        ).find(
                                            (cell) =>
                                                cell.activityName ===
                                                'StartActivity'
                                        );
                                        return (
                                            start?.definedVariables
                                                ?.value || []
                                        ).map((variable) => ({
                                            Label:
                                                definition.Name +
                                                ' — V' +
                                                definition.VersionNumber +
                                                ' — ' +
                                                variable.value.name,
                                            Name:
                                                definition.Name,
                                            VersionNumber:
                                                definition.VersionNumber,
                                            VariableName:
                                                variable.value.name,
                                            VariableType:
                                                variable.type,
                                        }));
                                    })
                            );
                            rows = loaded.flat();
                        }
                    }
                    return Array.isArray(rows)
                        ? rows.map((row) => ({
                              Uid: row.Uid,
                              Id: row.Id,
                              Name: row.Name,
                              Label: row.Label,
                              DelocalizedName: row.DelocalizedName,
                              GroupName: row.GroupName,
                              SourceType: row.SourceType,
                              MetadataType: row.MetadataType,
                              Type: row.Type,
                              EntityType: row.EntityType,
                              SetName: row.SetName,
                              VersionNumber: row.VersionNumber,
                              VersionUid: row.VersionUid,
                              DefinitionUid: row.DefinitionUid,
                              IsPublished: row.IsPublished,
                              VariableName: row.VariableName,
                              VariableType: row.VariableType,
                          }))
                        : [];
                })()`,
                returnByValue: true,
                awaitPromise: true,
            }
        );
        if (evaluated.exceptionDetails) {
            throw new Error(
                evaluated.exceptionDetails.exception?.description ||
                    evaluated.exceptionDetails.text
            );
        }
        return {
            supported: true,
            items: normalizeBrowserCatalogRows(
                kind,
                evaluated.result.value,
                query
            ),
        };
    } finally {
        // This disconnects only the debugging client. It never closes,
        // navigates, or otherwise mutates the authenticated browser tab.
        connection.socket.close();
    }
};

export { browserCatalogs };
