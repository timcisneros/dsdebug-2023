const DEBUG_URL = 'http://127.0.0.1:9223';
const TARGET_PATH = '/atlas/workflow/designer';
const delay = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));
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
const networkEvents = [];
socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message));
        else request.resolve(message.result);
        return;
    }
    if (
        message.method?.startsWith('Network.') &&
        message.params?.request?.url
    ) {
        networkEvents.push({
            method: message.method,
            url: message.params.request.url,
            requestMethod: message.params.request.method,
            postData: message.params.request.postData,
        });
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
const evaluate = async (expression) => {
    const response = await command('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
    });
    if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description);
    }
    return response.result.value;
};

await command('Network.enable');
const before = await evaluate(`(() => ({
    hasMonaco: typeof monaco !== 'undefined',
    models:
        typeof monaco === 'undefined'
            ? []
            : monaco.editor.getModels().map((model) => ({
                  language: model.getModeId?.() || '',
                  uri: model.uri?.toString?.() || '',
                  value: model.getValue(),
              })),
}))()`);
await evaluate(`(() => {
    const models = monaco.editor.getModels();
    const expressionModel = models.find(
        (model) => model.getModeId?.() === 'csharp'
    ) || models[0];
    expressionModel.setValue(
        'return "DSDEBUG_EXPRESSION_PARITY";'
    );
    return true;
})()`);
await delay(2500);
const after = await evaluate(`(() => {
    const container = document.querySelector('#expressionContainer');
    const controller = angular.element(container).scope().expressionCtrlr;
    return {
        models: monaco.editor.getModels().map((model) => ({
            language: model.getModeId?.() || '',
            uri: model.uri?.toString?.() || '',
            value: model.getValue(),
        })),
        additionalCode: controller.model.additionalCode,
        showAdditionalCode: controller.model.showAdditionalCode,
        output: controller.model.output,
        outputText:
            document.querySelector('#output')?.innerText || '',
        additionalCodeText:
            document.querySelector('#additional-code')?.innerText ||
            '',
    };
})()`);
await evaluate(`(() => {
    const container = document.querySelector('#expressionContainer');
    angular.element(container).scope().expressionCtrlr.model.buttons.cancel();
    return true;
})()`);
console.log(
    JSON.stringify(
        {
            before,
            after,
            networkEvents: networkEvents.filter(({ url }) =>
                /expression|compile|workflow/i.test(url)
            ),
        },
        null,
        2
    )
);
socket.close();
