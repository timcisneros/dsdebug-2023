const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL ||
    'http://127.0.0.1:9223';

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        /^https:\/\/[^/]*springcm\.com\/atlas\/workflow\/designer/i.test(
            candidate.url
        ) &&
        candidate.webSocketDebuggerUrl
);
if (!target) {
    throw new Error('Authenticated CLM designer tab not found.');
}

const socket = new WebSocket(target.webSocketDebuggerUrl);
let commandId = 0;
const pending = new Map();
socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
});
await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
});
const command = (method, params = {}) =>
    new Promise((resolve, reject) => {
        const id = ++commandId;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
    });

try {
    const evaluated = await command('Runtime.evaluate', {
        expression: `(async () => {
            const element =
                document.querySelector('[ng-controller]') ||
                document.body;
            const injector = angular.element(element).injector();
            const chooserFactory = injector.get('chooserFactory');
            const modelService = injector.get(
                'workflowPropertiesModelService'
            );
            const designData =
                injector.get('bootstrappedData').designData;
            const names = [
                'Contacts',
                'ContactsWithoutGroups',
                'ContactsOnlyGroups',
                'Users',
                'UsersWithoutGroups',
                'WorkerPools',
                'DocumentAttributes',
                'ESignatureTemplate',
                'DocLauncherForm',
                'Forms',
                'MetadataGroups',
            ];
            const contacts = chooserFactory.getChooser(
                designData.AccountId,
                modelService.ChooserTypes.Contacts,
                {},
                {},
                false
            );
            const groups = chooserFactory.getChooser(
                designData.AccountId,
                modelService.ChooserTypes.ContactsOnlyGroups,
                {},
                {},
                false
            );
            const contactResults =
                await contacts.contactsHandler.search(
                    'Test',
                    { type: [] },
                    'label--asc',
                    { maxResults: 20 }
                );
            const groupResults =
                await groups.contactsHandler.search(
                    'Test',
                    { type: ['security-group'] },
                    'label--asc',
                    { maxResults: 20 }
                );
            const summarizeResults = (result) => ({
                totalResults: result?.totalResults,
                results: (result?.results || []).map((item) => ({
                    id: item.id,
                    label: item.label,
                    type: item.type,
                    entityType: item.entityType,
                })),
            });
            return {
                factory: {
                    keys: Object.keys(chooserFactory).sort(),
                    getChooser:
                        chooserFactory.getChooser.toString(),
                },
                choosers: Object.fromEntries(
                    names.map((name) => {
                    const chooserType =
                        modelService.ChooserTypes[name];
                    if (!chooserType) {
                        return [name, { available: false }];
                    }
                    const chooser = chooserFactory.getChooser(
                        designData.AccountId,
                        chooserType,
                        {}
                    );
                    if (!chooser) {
                        return [
                            name,
                            {
                                available: false,
                                chooserType,
                            },
                        ];
                    }
                    const prototype = Object.getPrototypeOf(chooser);
                    return [
                        name,
                        {
                            available: true,
                            chooserType,
                            constructor:
                                chooser.constructor?.name || '',
                            methods: Object.fromEntries(
                                [
                                    'createChooserDataObject',
                                    'getChooserDataObjectPromise',
                                    'getPropertyObject',
                                ].map((method) => [
                                    method,
                                    typeof chooser[method] ===
                                    'function'
                                        ? chooser[
                                              method
                                          ].toString()
                                        : null,
                                ])
                            ),
                            prototypeKeys:
                                Object.getOwnPropertyNames(
                                    prototype
                                ).sort(),
                        },
                    ];
                    })
                ),
                catalogData: {
                    accountId: designData.AccountId,
                    workerPools: (
                        designData.WorkerPools || []
                    ).map((item) => ({
                        Uid: item.Uid,
                        Name: item.Name,
                    })),
                    dataKeys: Object.keys(designData)
                        .filter((key) =>
                            /(?:contact|user|group|pool)/i.test(key)
                        )
                        .sort(),
                },
                liveSearch: {
                    contacts: summarizeResults(contactResults),
                    groups: summarizeResults(groupResults),
                },
            };
        })()`,
        returnByValue: true,
        awaitPromise: true,
    });
    if (evaluated.exceptionDetails) {
        throw new Error(
            evaluated.exceptionDetails.exception?.description ||
                evaluated.exceptionDetails.text
        );
    }
    console.log(
        JSON.stringify(evaluated.result.value, null, 2)
    );
} finally {
    socket.close();
}
