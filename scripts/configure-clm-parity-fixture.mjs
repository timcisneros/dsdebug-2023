const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const FIXTURE_NAME =
    process.env.DSDEBUG_CLM_PARITY_WORKFLOW ||
    'DSDebug Parity Core';
const targetArgument = process.argv.indexOf('--target-id');
const targetId =
    targetArgument >= 0 ? process.argv[targetArgument + 1] : '';
if (!targetId) throw new Error('--target-id is required.');

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.id === targetId &&
        candidate.url.includes('/atlas/workflow/designer') &&
        candidate.webSocketDebuggerUrl
);
if (!target) throw new Error('Parity designer target not found.');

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
const evaluate = async (expression) => {
    const result = await command('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
    });
    if (result.exceptionDetails) {
        throw new Error(
            result.exceptionDetails.exception?.description ||
                result.exceptionDetails.text
        );
    }
    return result.result.value;
};

const initial = await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const controller = angular.element(element).scope().ctrlr;
    return {
        name: controller.model.designDefinitionInfo.name,
        versionUid:
            controller.model.designDefinitionInfo.selectedVersionUid ||
            controller.model.designDefinitionInfo.versionUid ||
            '',
    };
})()`);
if (
    initial.versionUid &&
    initial.versionUid !==
        '00000000-0000-0000-0000-000000000000'
) {
    throw new Error(
        'Refusing to repurpose a saved workflow as the parity fixture.'
    );
}

await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const controller = angular.element(element).scope().ctrlr;
    controller.model.designDefinitionInfo.name =
        ${JSON.stringify(FIXTURE_NAME)};
    controller.model.buttons.modalNext();
    return true;
})()`);
await new Promise((resolve) => setTimeout(resolve, 1500));
await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    angular
        .element(element)
        .scope()
        .ctrlr.model.buttons.save();
    return true;
})()`);

let saved;
for (let attempt = 0; attempt < 120; attempt += 1) {
    saved = await evaluate(`(() => {
        const element = document.querySelector(
            '[ng-controller^="workflowDesignerController"]'
        );
        const info =
            angular.element(element).scope().ctrlr.model
                .designDefinitionInfo;
        return {
            name: info.name,
            versionUid:
                info.selectedVersionUid ||
                info.versionUid ||
                '',
            versionNumber: info.versionNumber || 0,
        };
    })()`);
    if (
        saved.name === FIXTURE_NAME &&
        saved.versionUid &&
        saved.versionUid !==
            '00000000-0000-0000-0000-000000000000'
    ) {
        break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (attempt === 119) {
        throw new Error('The parity fixture was not saved.');
    }
}
console.log(
    JSON.stringify(
        {
            fixture: saved,
            targetId,
        },
        null,
        2
    )
);
socket.close();
