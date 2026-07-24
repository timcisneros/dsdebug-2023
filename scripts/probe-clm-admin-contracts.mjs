const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const DEFAULT_PATHS = [
    '/atlas/Admin/DocLauncherConfig',
    '/atlas/d/Admin/AttributeGroups',
];
const requestedPaths = process.argv
    .slice(2)
    .filter((argument) => argument.startsWith('/'));
const paths =
    requestedPaths.length > 0 ? requestedPaths : DEFAULT_PATHS;

const isAllowedPath = (path) =>
    /^\/atlas\/(?:d\/)?Admin\/[A-Za-z0-9/_-]+$/.test(path);
if (paths.some((path) => !isAllowedPath(path))) {
    throw new Error(
        'Admin probes are restricted to read-only /atlas/Admin or /atlas/d/Admin paths.'
    );
}

const getTargets = async () =>
    (await (await fetch(`${DEBUG_URL}/json/list`)).json());
const authenticatedTarget = (await getTargets()).find(
    (target) =>
        target.type === 'page' &&
        /^https:\/\/[^/]*springcm\.com\/atlas\//i.test(target.url) &&
        target.webSocketDebuggerUrl
);
if (!authenticatedTarget) {
    throw new Error('Authenticated CLM browser target not found.');
}
const tenantOrigin = new URL(authenticatedTarget.url).origin;

const createTarget = async (path) => {
    const url = new URL(path, tenantOrigin);
    const response = await fetch(
        `${DEBUG_URL}/json/new?${encodeURIComponent(url.href)}`,
        { method: 'PUT' }
    );
    if (!response.ok) {
        throw new Error(
            `Unable to open ${path} (${response.status}).`
        );
    }
    return response.json();
};

const connect = async (target) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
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
    return { socket, command };
};

const waitForReadyTarget = async (id) => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
        const target = (await getTargets()).find(
            (candidate) => candidate.id === id
        );
        if (target?.webSocketDebuggerUrl) {
            const connection = await connect(target);
            const result = await connection.command(
                'Runtime.evaluate',
                {
                    expression: 'document.readyState',
                    returnByValue: true,
                }
            );
            if (
                ['interactive', 'complete'].includes(
                    result.result.value
                )
            ) {
                return connection;
            }
            connection.socket.close();
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('The CLM admin page did not become ready.');
};

const capturePageContract = async (connection) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const evaluated = await connection.command('Runtime.evaluate', {
        expression: `(() => {
            const urlShape = (raw) => {
                const url = new URL(raw, location.href);
                return {
                    pathname: url.pathname,
                    queryKeys: [...url.searchParams.keys()].sort(),
                };
            };
            const visible = (element) => {
                const bounds = element.getBoundingClientRect();
                let current = element;
                while (current) {
                    const style = getComputedStyle(current);
                    if (
                        style.display === 'none' ||
                        style.visibility === 'hidden' ||
                        Number(style.opacity) === 0
                    ) return false;
                    current =
                        current.parentElement ||
                        current.getRootNode()?.host ||
                        null;
                }
                return bounds.width > 0 && bounds.height > 0;
            };
            const deepQueryAll = (root, selector) => {
                const matches = [...root.querySelectorAll(selector)];
                for (const element of root.querySelectorAll('*')) {
                    if (element.shadowRoot) {
                        matches.push(
                            ...deepQueryAll(
                                element.shadowRoot,
                                selector
                            )
                        );
                    }
                }
                return matches;
            };
            const roots = [
                document,
                ...[...document.querySelectorAll('iframe')]
                    .map((frame) => frame.contentDocument)
                    .filter(Boolean),
            ];
            const queryAll = (selector) =>
                roots.flatMap((root) =>
                    deepQueryAll(root, selector)
                );
            const cleanLabel = (value) =>
                String(value || '')
                    .replace(
                        /[^\\s@]+@[^\\s@]+\\.[^\\s@]+/g,
                        '[account]'
                    )
                    .trim()
                    .slice(0, 120);
            return {
                location: urlShape(location.href),
                title: document.title,
                frames: [
                    ...document.querySelectorAll('iframe'),
                ].map((frame) => ({
                    source: frame.src
                        ? urlShape(frame.src)
                        : null,
                    accessible: Boolean(frame.contentDocument),
                })),
                fields: [
                    ...queryAll(
                        'input, select, textarea, [role="combobox"]'
                    ),
                ]
                    .filter(visible)
                    .map((element) => ({
                        tag: element.tagName,
                        type: element.getAttribute('type') || '',
                        name: element.getAttribute('name') || '',
                        id: element.id || '',
                        role: element.getAttribute('role') || '',
                        label: cleanLabel(
                            element.labels?.[0]?.innerText ||
                            element.getAttribute('aria-label') ||
                            element.placeholder
                        ),
                        required:
                            element.required ||
                            element.getAttribute('aria-required') ===
                                'true',
                        multiple: element.multiple === true,
                    })),
                actions: [
                    ...queryAll(
                        'button, [role="button"], [role="tab"]'
                    ),
                ]
                    .filter(visible)
                    .map((element) => ({
                        role: element.getAttribute('role') || '',
                        text: cleanLabel(
                            element.innerText ||
                            element.getAttribute('aria-label') ||
                            element.title
                        ),
                    }))
                    .filter(
                        (item) =>
                            item.text &&
                            item.text !== '[account]'
                    ),
                adminRoutes: [
                    ...queryAll('a[href]'),
                ]
                    .filter(visible)
                    .map((link) => urlShape(link.href))
                    .filter((url) =>
                        /^\\/atlas\\/(?:d\\/)?Admin\\//i.test(
                            url.pathname
                        )
                    ),
                resources: performance
                    .getEntriesByType('resource')
                    .map((entry) => urlShape(entry.name))
                    .filter(
                        (resource) =>
                            !/\\.(?:css|js|png|jpe?g|gif|svg|woff2?)$/i.test(
                                resource.pathname
                            )
                    ),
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
    return evaluated.result.value;
};

const captures = [];
for (const path of paths) {
    const target =
        (await getTargets()).find(
            (candidate) =>
                candidate.type === 'page' &&
                new URL(candidate.url).pathname === path &&
                candidate.webSocketDebuggerUrl
        ) || (await createTarget(path));
    const connection = await waitForReadyTarget(target.id);
    captures.push(await capturePageContract(connection));
    connection.socket.close();
}

console.log(
    JSON.stringify(
        {
            format: 'dsdebug.clm-admin-contracts',
            version: 1,
            captures,
        },
        null,
        2
    )
);
