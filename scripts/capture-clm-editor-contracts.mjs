import { writeFile } from 'node:fs/promises';

const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const TARGET_PATH = '/atlas/workflow/designer';
const outputArgument = process.argv.indexOf('--output');
const OUTPUT =
    outputArgument >= 0
        ? process.argv[outputArgument + 1]
        : 'clm-editor-contracts.capture.json';

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        candidate.url.includes(TARGET_PATH) &&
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
const evaluated = await command('Runtime.evaluate', {
    expression: `(async () => {
        const element =
            document.querySelector('#expressionContainer') ||
            document.querySelector('[ng-controller]') ||
            document.body;
        const service = angular
            .element(element)
            .injector()
            .get('workflowDataService');
        const response = await service.designerPresentation();
        const presentation = JSON.parse(
            response.designerPresentation
        );
        return Object.fromEntries(
            Object.entries(presentation.activities || {}).map(
                ([activityName, activity]) => [
                    activityName,
                    {
                        model: activity.model,
                        props: activity.props || {},
                        propGroups: activity.propGroups || {},
                        outputs: activity.outputs || [],
                    },
                ]
            )
        );
    })()`,
    returnByValue: true,
    awaitPromise: true,
});
socket.close();
if (evaluated.exceptionDetails) {
    throw new Error(
        evaluated.exceptionDetails.exception?.description ||
            evaluated.exceptionDetails.text
    );
}

const activities = evaluated.result.value;
const capture = {
    format: 'dsdebug.clm-editor-contracts',
    version: 1,
    activities,
};
const sensitivePaths = [];
const inspectSensitiveValues = (value, path = '$') => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        const childPath = `${path}.${key}`;
        if (
            /^(authorization|access.?token|refresh.?token|password|cookie|session)$/i.test(
                key
            ) &&
            child !== null &&
            typeof child !== 'object' &&
            String(child).trim() !== ''
        ) {
            sensitivePaths.push(childPath);
        }
        if (
            typeof child === 'string' &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(child.trim())
        ) {
            sensitivePaths.push(childPath);
        }
        inspectSensitiveValues(child, childPath);
    }
};
inspectSensitiveValues(capture);
if (sensitivePaths.length > 0) {
    throw new Error(
        `The editor contract capture contained a credential-like or tenant-identifying value at: ${sensitivePaths.join(', ')}`
    );
}
const serialized = JSON.stringify(capture, null, 2);
await writeFile(OUTPUT, `${serialized}\n`, {
    encoding: 'utf8',
    flag: 'wx',
});
console.log(
    JSON.stringify(
        {
            output: OUTPUT,
            activityCount: Object.keys(activities).length,
            propertyCount: Object.values(activities).reduce(
                (count, activity) =>
                    count + Object.keys(activity.props).length,
                0
            ),
        },
        null,
        2
    )
);
