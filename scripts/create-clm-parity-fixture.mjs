const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const FIXTURE_NAME =
    process.env.DSDEBUG_CLM_PARITY_WORKFLOW ||
    'DSDebug Parity Core';

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        candidate.url.includes('/atlas/workflow') &&
        !candidate.url.includes('/designer') &&
        candidate.webSocketDebuggerUrl
);
if (!target) throw new Error('Authenticated CLM workflow tab not found.');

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

const existing = await evaluate(`(async () => {
    const request = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((url) =>
            url.includes('/workflow/DefinitionList')
        );
    const payload = await (
        await fetch(request, { credentials: 'same-origin' })
    ).json();
    return JSON.parse(payload.items || '[]')
        .filter((item) => item.Name === ${JSON.stringify(FIXTURE_NAME)})
        .map((item) => ({
            definitionUid: item.DefinitionUid,
            name: item.Name,
            published: item.IsPublished === true,
        }));
})()`);
if (existing.length > 0) {
    console.log(
        JSON.stringify(
            {
                created: false,
                fixture: existing[0],
            },
            null,
            2
        )
    );
    socket.close();
    process.exit(0);
}

await evaluate(`(() => {
    for (const element of document.querySelectorAll('*')) {
        const scope = angular.element(element).scope?.();
        if (!scope) continue;
        for (const value of Object.values(scope)) {
            if (
                value &&
                typeof value.newAdvancedWorkflow === 'function'
            ) {
                value.newAdvancedWorkflow();
                return true;
            }
        }
    }
    throw new Error('New Advanced Workflow action was not found.');
})()`);

for (let attempt = 0; attempt < 120; attempt += 1) {
    const pathname = await evaluate('location.pathname');
    if (pathname.includes('/workflow/designer')) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (attempt === 119) {
        throw new Error('The new workflow designer did not load.');
    }
}
await new Promise((resolve) => setTimeout(resolve, 1500));

await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    if (!element) {
        throw new Error('Workflow Designer controller was not found.');
    }
    const controller = angular.element(element).scope().ctrlr;
    controller.model.designDefinitionInfo.name =
        ${JSON.stringify(FIXTURE_NAME)};
    controller.model.buttons.modalNext();
    return true;
})()`);
await new Promise((resolve) => setTimeout(resolve, 1000));

await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const controller = angular.element(element).scope().ctrlr;
    controller.model.buttons.save();
    return true;
})()`);

let fixture;
for (let attempt = 0; attempt < 120; attempt += 1) {
    fixture = await evaluate(`(() => {
        const element = document.querySelector(
            '[ng-controller^="workflowDesignerController"]'
        );
        const model =
            angular.element(element).scope().ctrlr.model;
        return {
            name: model.designDefinitionInfo.name,
            versionUid:
                model.designDefinitionInfo.selectedVersionUid || '',
            versionNumber:
                model.designDefinitionInfo.versionNumber || 0,
        };
    })()`);
    if (
        fixture.name === FIXTURE_NAME &&
        fixture.versionUid &&
        fixture.versionUid !==
            '00000000-0000-0000-0000-000000000000'
    ) {
        break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (attempt === 119) {
        throw new Error('The parity workflow was not saved.');
    }
}

console.log(
    JSON.stringify(
        {
            created: true,
            fixture,
            pathname: await evaluate('location.pathname'),
        },
        null,
        2
    )
);
socket.close();
