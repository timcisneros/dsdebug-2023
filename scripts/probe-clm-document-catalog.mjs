const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const DOCUMENT_PATH = '/atlas/d/Documents/BrowseDocuments';

const targets = await (
    await fetch(`${DEBUG_URL}/json/list`)
).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        new URL(candidate.url).pathname === DOCUMENT_PATH &&
        candidate.webSocketDebuggerUrl
);
if (!target) {
    throw new Error(
        'Keep the authenticated CLM Documents tab open before running this read-only probe.'
    );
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

const evaluated = await command('Runtime.evaluate', {
    expression: `(async () => {
        const urlShape = (raw) => {
            const url = new URL(raw, location.href);
            return {
                pathname: url.pathname,
                queryKeys: [...url.searchParams.keys()].sort(),
            };
        };
        const clean = (value) =>
            String(value || '')
                .replace(
                    /[^\\s@]+@[^\\s@]+\\.[^\\s@]+/g,
                    '[account]'
                )
                .trim()
                .slice(0, 120);
        const rows = [
            ...document.querySelectorAll(
                '[role="row"], tr, [data-uid], [data-id]'
            ),
        ]
            .map((element) => ({
                text: clean(element.innerText),
                attributes: Object.fromEntries(
                    [...element.attributes]
                        .filter((attribute) =>
                            /(?:uid|id|key|type)$/i.test(
                                attribute.name
                            )
                        )
                        .map((attribute) => [
                            attribute.name,
                            clean(attribute.value),
                        ])
                ),
            }))
            .filter((row) => row.text || Object.keys(row.attributes).length)
            .slice(0, 100);
        const angularElements = [
            ...document.querySelectorAll(
                '[ng-controller], [data-ng-controller]'
            ),
        ].map((element) => ({
            controller:
                element.getAttribute('ng-controller') ||
                element.getAttribute('data-ng-controller'),
            id: element.id,
            scopeKeys:
                globalThis.angular
                    ? Object.keys(
                          angular.element(element).scope() || {}
                      )
                          .filter(
                              (key) =>
                                  !key.startsWith('$') &&
                                  typeof angular
                                      .element(element)
                                      .scope()?.[key] !== 'function'
                          )
                          .sort()
                    : [],
        }));
        let chooserSearch;
        try {
            const handler = new SpringCM.UI.Handler.NodeHandler(
                Atlas.basePathSlash +
                    'Documents/Controls/NodeChooser/GetNodes.ashx'
            );
            const result = await handler.search(
                '',
                {
                    includeDocuments: true,
                    includeFolders: true,
                },
                'label--asc',
                {
                    searchMode: 'folder',
                    includeDocuments: true,
                    includeFolders: true,
                    maxResults: 20,
                }
            );
            chooserSearch = {
                results: (result?.results || []).map((item) => ({
                    id: item.id,
                    label: clean(item.label),
                    type: item.type,
                    handlerNodeType: item.handlerNodeType,
                })),
                totalResults: result?.totalResults,
            };
        } catch (error) {
            chooserSearch = {
                error: String(error?.message || error),
            };
        }
        return {
            location: urlShape(location.href),
            resources: performance
                .getEntriesByType('resource')
                .map((entry) => urlShape(entry.name))
                .filter(
                    (entry) =>
                        !/\\.(?:css|js|png|jpe?g|gif|svg|woff2?)$/i.test(
                            entry.pathname
                        )
                ),
            angularElements,
            links: [...document.querySelectorAll('a[href]')]
                .map((link) => {
                    const url = new URL(link.href, location.href);
                    return {
                        text: clean(link.innerText || link.title),
                        pathname: url.pathname,
                        query: Object.fromEntries(url.searchParams),
                        onclick: clean(
                            link.getAttribute('onclick') ||
                                link.getAttribute(
                                    'data-bind'
                                )
                        ),
                    };
                })
                .filter(
                    (link) =>
                        link.text &&
                        /(?:Document|Folder|Browse|View|test|Training|Project|\\.spackage)/i.test(
                            link.text
                        )
                )
                .slice(0, 100),
            rows,
            chooserSearch,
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
console.log(JSON.stringify(evaluated.result.value, null, 2));
// Disconnecting this client does not close or navigate the browser tab.
socket.close();
