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
if (!target) throw new Error('Authenticated CLM designer tab not found.');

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
            const root =
                document.querySelector('[ng-controller]') ||
                document.body;
            const injector = angular.element(root).injector();
            const modalService = injector.get(
                'workflowModalService'
            );
            const modelService = injector.get(
                'workflowPropertiesModelService'
            );
            const designData =
                injector.get('bootstrappedData').designData;
            const modal = document.querySelector(
                '#workflow-document-attribute-modal'
            );
            modalService.init({
                modalValue: [],
                params: {
                    accountId: designData.AccountId,
                    modelService,
                },
                options: { modal: {} },
            });
            SpringCM.UI.Modal.show(modal, true);
            await new Promise((resolve) =>
                setTimeout(resolve, 1500)
            );

            const describe = (element) => ({
                tag: element.tagName.toLowerCase(),
                id: element.id || '',
                role: element.getAttribute('role') || '',
                attributes: Object.fromEntries(
                    [...element.attributes]
                        .filter(
                            (attribute) =>
                                !/value|account|user|email/i.test(
                                    attribute.name
                                )
                        )
                        .map((attribute) => [
                            attribute.name,
                            attribute.value.slice(0, 120),
                        ])
                ),
                ownKeys: Object.keys(element)
                    .filter(
                        (key) =>
                            typeof element[key] === 'function'
                    )
                    .sort(),
                prototypeMethods: Object.getOwnPropertyNames(
                    Object.getPrototypeOf(element)
                )
                    .filter(
                        (key) =>
                            typeof element[key] === 'function'
                    )
                    .sort(),
                angular: (() => {
                    const scope =
                        angular.element(element).isolateScope?.() ||
                        angular.element(element).scope?.();
                    if (!scope) return null;
                    return {
                        keys: Object.keys(scope)
                            .filter((key) => !key.startsWith('$'))
                            .sort(),
                        methods: Object.fromEntries(
                            Object.entries(scope)
                                .filter(
                                    ([key, value]) =>
                                        !key.startsWith('$') &&
                                        typeof value === 'function'
                                )
                                .map(([key, value]) => [
                                    key,
                                    value.toString(),
                                ])
                        ),
                    };
                })(),
            });
            const all = [];
            const visit = (node) => {
                for (const element of node.querySelectorAll('*')) {
                    if (
                        element.tagName.toLowerCase() ===
                            'document-attribute-chooser' ||
                        element.id.startsWith(
                            'document-attribute-'
                        )
                    ) {
                        all.push(describe(element));
                    }
                    if (element.shadowRoot) {
                        visit(element.shadowRoot);
                    }
                }
            };
            visit(document);
            const relatedResourceUrls = [
                ...new Set(
                    performance
                .getEntriesByType('resource')
                .map((entry) => entry.name)
                        .filter(
                            (raw) =>
                                /attribute|metadata/i.test(
                                    new URL(raw).pathname
                                )
                        )
                ),
            ];
            const resources = relatedResourceUrls.map((raw) => {
                    const url = new URL(raw);
                    return {
                        pathname: url.pathname,
                        queryKeys: [
                            ...url.searchParams.keys(),
                        ].sort(),
                    };
                });
            const responseShapes = [];
            const scriptContracts = [];
            const shape = (value, depth = 0) => {
                if (value === null) return 'null';
                if (Array.isArray(value)) {
                    return {
                        type: 'array',
                        length: value.length,
                        item:
                            value.length > 0 && depth < 6
                                ? shape(value[0], depth + 1)
                                : undefined,
                    };
                }
                if (typeof value !== 'object') return typeof value;
                if (depth >= 6) return { type: 'object' };
                return Object.fromEntries(
                    Object.entries(value).map(([key, child]) => [
                        key,
                        shape(child, depth + 1),
                    ])
                );
            };
            for (const raw of relatedResourceUrls) {
                const url = new URL(raw);
                if (
                    url.pathname.endsWith(
                        '/Web/scripts/docAttribute.js'
                    )
                ) {
                    const source = await (
                        await fetch(raw, {
                            credentials: 'same-origin',
                            cache: 'no-store',
                        })
                    ).text();
                    const snippets = [];
                    for (const term of [
                        'function hD',
                        'hD=',
                        'metadataType',
                        'groupName',
                        'typeId',
                        'ChildAttributes',
                        'ObjectId',
                    ]) {
                        let index = source.indexOf(term);
                        while (
                            index >= 0 &&
                            snippets.length < 24
                        ) {
                            snippets.push(
                                source.slice(
                                    Math.max(0, index - 500),
                                    index + 1000
                                )
                            );
                            index = source.indexOf(
                                term,
                                index + term.length
                            );
                        }
                    }
                    scriptContracts.push({
                        pathname: url.pathname,
                        length: source.length,
                        snippets: [...new Set(snippets)],
                    });
                    continue;
                }
                if (
                    url.pathname !==
                    '/atlas/Workflow/MetadataObjectChooser/GetMetadataObjects'
                ) continue;
                const response = await fetch(raw, {
                    credentials: 'same-origin',
                    cache: 'no-store',
                });
                responseShapes.push({
                    pathname: url.pathname,
                    status: response.status,
                    body: shape(await response.json()),
                });
            }
            SpringCM.UI.Modal.show(modal, false);
            modalService.postUpdate(
                modelService.ModalTypes.DocumentAttribute
            );
            return {
                elements: all,
                resources,
                responseShapes,
                scriptContracts,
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
