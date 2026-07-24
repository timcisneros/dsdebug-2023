const DEBUG_URL = 'http://127.0.0.1:9223';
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
const response = await command('Runtime.evaluate', {
    expression: `(() => {
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.width > 0 && bounds.height > 0;
        };
        const expressionText = [...document.querySelectorAll('*')]
            .find(
                (element) =>
                    visible(element) &&
                    element.children.length === 0 &&
                    element.textContent.trim() === 'Expression Builder'
            );
        let modal = expressionText;
        while (
            modal?.parentElement &&
            !modal.querySelector('button')
        ) {
            modal = modal.parentElement;
        }
        for (let depth = 0; depth < 4 && modal?.parentElement; depth += 1) {
            modal = modal.parentElement;
        }
        const angularElements = modal
            ? [...modal.querySelectorAll('[ng-controller], [ng-model], [ng-click]')]
                  .map((element) => ({
                      tag: element.tagName,
                      controller:
                          element.getAttribute('ng-controller') || '',
                      model: element.getAttribute('ng-model') || '',
                      click: element.getAttribute('ng-click') || '',
                      id: element.id || '',
                      text: (element.innerText || '').trim().slice(0, 300),
                  }))
                  .filter(
                      ({ controller, model, click }) =>
                          controller || model || click
                  )
            : [];
        const expressionContainer =
            document.querySelector('#expressionContainer');
        const expressionScope = expressionContainer
            ? angular.element(expressionContainer).scope()
            : null;
        const expressionController =
            expressionScope?.expressionCtrlr;
        const seen = new WeakSet();
        const serialize = (value) =>
            JSON.parse(
                JSON.stringify(value, (key, child) => {
                    if (typeof child === 'function') {
                        return '[function]';
                    }
                    if (
                        child &&
                        typeof child === 'object'
                    ) {
                        if (seen.has(child)) return '[circular]';
                        seen.add(child);
                    }
                    return child;
                })
            );
        return {
            modalText: (modal?.innerText || '').trim().slice(0, 12000),
            modalHtml: (modal?.outerHTML || '').slice(0, 30000),
            angularElements,
            expression: expressionController
                ? {
                      controllerKeys:
                          Object.keys(expressionController),
                      modelKeys: Object.keys(
                          expressionController.model || {}
                      ),
                      model: serialize(
                          expressionController.model || {}
                      ),
                      html: expressionContainer.outerHTML.slice(
                          0,
                          30000
                      ),
                  }
                : null,
            resources: performance
                .getEntriesByType('resource')
                .map(({ name, initiatorType }) => ({ name, initiatorType }))
                .filter(({ name }) =>
                    /expression|compile|workflow/i.test(name)
                )
                .slice(-100),
        };
    })()`,
    returnByValue: true,
});
if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description);
}
console.log(JSON.stringify(response.result.value, null, 2));
socket.close();
