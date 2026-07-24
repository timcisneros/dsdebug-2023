const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const TARGET_PATH = '/atlas/Admin/DocLauncherConfig';
const tabs = [
    'Configurations',
    'Forms',
    'Forms Library',
    'Settings',
];

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        new URL(candidate.url).pathname === TARGET_PATH &&
        candidate.webSocketDebuggerUrl
);
if (!target) {
    throw new Error(
        'Authenticated Document Generation admin tab not found.'
    );
}

const socket = new WebSocket(target.webSocketDebuggerUrl);
let commandId = 0;
const pending = new Map();
const responses = new Map();
socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) {
            request.reject(new Error(message.error.message));
        } else {
            request.resolve(message.result);
        }
        return;
    }
    if (message.method === 'Network.responseReceived') {
        const url = new URL(message.params.response.url);
        if (
            url.origin === new URL(target.url).origin &&
            url.pathname.startsWith(
                '/atlas/Admin/DocLauncherConfig/'
            )
        ) {
            responses.set(message.params.requestId, {
                method:
                    message.params.response.requestHeadersText
                        ?.match(/^([A-Z]+) /)?.[1] || '',
                status: message.params.response.status,
                pathname: url.pathname,
                queryKeys: [...url.searchParams.keys()].sort(),
            });
        }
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
await command('Network.enable');

for (const tab of tabs) {
    const evaluated = await command('Runtime.evaluate', {
        expression: `(() => {
            const expected = ${JSON.stringify(tab)};
            const visible = (element) => {
                const bounds = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return (
                    bounds.width > 0 &&
                    bounds.height > 0 &&
                    style.display !== 'none' &&
                    style.visibility !== 'hidden'
                );
            };
            const matches = [
                ...document.querySelectorAll(
                    'button, [role="tab"], [role="button"]'
                ),
            ].filter(
                (element) =>
                    visible(element) &&
                    element.textContent.trim() === expected
            );
            if (matches.length !== 1) {
                throw new Error(
                    'Expected one tab named ' +
                        expected +
                        '; found ' +
                        matches.length +
                        '.'
                );
            }
            matches[0].click();
            return true;
        })()`,
        returnByValue: true,
    });
    if (evaluated.exceptionDetails) {
        throw new Error(
            evaluated.exceptionDetails.exception?.description ||
                evaluated.exceptionDetails.text
        );
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
}

const shapeOf = (value, depth = 0) => {
    if (value === null) return 'null';
    if (typeof value === 'string') {
        try {
            return {
                serializedJson: shapeOf(JSON.parse(value), depth),
            };
        } catch {
            return 'string';
        }
    }
    if (Array.isArray(value)) {
        return {
            type: 'array',
            length: value.length,
            item:
                value.length > 0 && depth < 6
                    ? shapeOf(value[0], depth + 1)
                    : undefined,
        };
    }
    if (typeof value !== 'object') return typeof value;
    if (depth >= 6) return { type: 'object' };
    return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
            key,
            shapeOf(child, depth + 1),
        ])
    );
};

const contracts = [];
for (const [requestId, response] of responses) {
    let bodyShape = null;
    try {
        const result = await command('Network.getResponseBody', {
            requestId,
        });
        const text = result.base64Encoded
            ? Buffer.from(result.body, 'base64').toString('utf8')
            : result.body;
        try {
            bodyShape = shapeOf(JSON.parse(text));
        } catch {
            bodyShape = 'non-json';
        }
    } catch {
        bodyShape = 'unavailable';
    }
    contracts.push({ ...response, bodyShape });
}
const existing = await command('Runtime.evaluate', {
    expression: `(async () => {
        const shapeOf = (value, depth = 0) => {
            if (value === null) return 'null';
            if (typeof value === 'string') {
                try {
                    return {
                        serializedJson: shapeOf(
                            JSON.parse(value),
                            depth
                        ),
                    };
                } catch {
                    return 'string';
                }
            }
            if (Array.isArray(value)) {
                return {
                    type: 'array',
                    length: value.length,
                    item:
                        value.length > 0 && depth < 6
                            ? shapeOf(value[0], depth + 1)
                            : undefined,
                };
            }
            if (typeof value !== 'object') return typeof value;
            if (depth >= 6) return { type: 'object' };
            return Object.fromEntries(
                Object.entries(value).map(([key, child]) => [
                    key,
                    shapeOf(child, depth + 1),
                ])
            );
        };
        const urls = [
            ...new Set(
                performance
                    .getEntriesByType('resource')
                    .map((entry) => entry.name)
                    .filter((raw) =>
                        new URL(raw).pathname.startsWith(
                            '/atlas/Admin/DocLauncherConfig/'
                        )
                    )
            ),
        ];
        const results = [];
        for (const raw of urls) {
            const url = new URL(raw);
            const response = await fetch(raw, {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            let bodyShape = 'non-json';
            try {
                bodyShape = shapeOf(await response.json());
            } catch {}
            results.push({
                method: 'GET',
                status: response.status,
                pathname: url.pathname,
                queryKeys: [...url.searchParams.keys()].sort(),
                bodyShape,
            });
        }
        return results;
    })()`,
    returnByValue: true,
    awaitPromise: true,
});
if (existing.exceptionDetails) {
    throw new Error(
        existing.exceptionDetails.exception?.description ||
            existing.exceptionDetails.text
    );
}
for (const contract of existing.result.value || []) {
    if (
        !contracts.some(
            (candidate) =>
                candidate.pathname === contract.pathname
        )
    ) {
        contracts.push(contract);
    }
}
socket.close();

console.log(
    JSON.stringify(
        {
            format: 'dsdebug.clm-doc-launcher-contracts',
            version: 1,
            tabs,
            contracts,
        },
        null,
        2
    )
);
