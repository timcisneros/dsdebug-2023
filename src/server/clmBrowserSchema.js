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
            socket.addEventListener('open', resolve, {
                once: true,
            });
            socket.addEventListener('error', reject, {
                once: true,
            });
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
                    socket.send(
                        JSON.stringify({ id, method, params })
                    );
                }),
                15000,
                `Timed out reading ${method} from the authenticated CLM browser.`
            ),
    };
};

const parseSchema = (schema) => {
    const parsed =
        typeof schema === 'string' ? JSON.parse(schema) : schema;
    if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !Array.isArray(parsed.nodes)
    ) {
        throw new Error(
            'The CLM schema response did not contain a nodes array.'
        );
    }
    return parsed;
};

export const importClmVariableSchema = async ({
    action,
    xml,
    uid,
    displayType,
    debugUrl,
    fetchImplementation = fetch,
    WebSocketImplementation = WebSocket,
}) => {
    if (!['xml', 'tenant'].includes(action)) {
        throw new Error(`Unsupported schema action: ${action}`);
    }
    if (action === 'xml' && typeof xml !== 'string') {
        throw new Error('XML text is required.');
    }
    if (
        action === 'tenant' &&
        (typeof uid !== 'string' ||
            !['Document', 'Folder'].includes(displayType))
    ) {
        throw new Error(
            'A document or folder identifier and display type are required.'
        );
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
                    const injector =
                        angular.element(element).injector();
                    const variableService =
                        injector.get('variableService');
                    const result =
                        ${JSON.stringify(action)} === 'xml'
                            ? await variableService.getSchemaFromXml(
                                  encodeURIComponent(
                                      ${JSON.stringify(xml || '')}
                                  )
                              )
                            : await variableService.getSchema(
                                  ${JSON.stringify(uid || '')},
                                  ${JSON.stringify(displayType || '')}
                              );
                    return {
                        success: result?.success === true,
                        schema: result?.schema,
                        error:
                            result?.error ||
                            result?.message ||
                            '',
                    };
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
        const result = evaluated.result.value;
        if (!result?.success) {
            throw new Error(
                result?.error ||
                    'CLM could not create a variable schema.'
            );
        }
        return { success: true, schema: parseSchema(result.schema) };
    } finally {
        // Disconnect only this debugging client. The authenticated tab
        // remains open and is never navigated or closed.
        connection.socket.close();
    }
};

export { parseSchema };
