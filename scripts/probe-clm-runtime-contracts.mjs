const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const TARGET_PATH = '/atlas/workflow/designer';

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
        const presentationResponse =
            await service.designerPresentation();
        const presentation = JSON.parse(
            presentationResponse.designerPresentation
        );
        const wsdlResult = await service.loadWsdls();
        const shape = (value, depth = 0) => {
            if (value === null) return 'null';
            if (Array.isArray(value)) {
                return {
                    type: 'array',
                    length: value.length,
                    item:
                        value.length > 0 && depth < 4
                            ? shape(value[0], depth + 1)
                            : undefined,
                };
            }
            if (typeof value !== 'object') return typeof value;
            if (depth >= 4) return { type: 'object' };
            return Object.fromEntries(
                Object.entries(value).map(([key, child]) => [
                    key,
                    shape(child, depth + 1),
                ])
            );
        };
        const activities = presentation?.activities || {};
        return {
            presentation: shape(presentationResponse),
            activityContracts: Object.fromEntries(
                [
                    'SendEmailActivity',
                    'ApproveDocumentsActivity',
                    'WebServiceActivity',
                ]
                    .filter((name) => activities[name])
                    .map((name) => [name, shape(activities[name])])
            ),
            wsdl: shape(wsdlResult),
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
socket.close();
