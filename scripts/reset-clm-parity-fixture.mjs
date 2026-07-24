const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const FIXTURE_NAME =
    process.env.DSDEBUG_CLM_PARITY_WORKFLOW ||
    'DSDebug Parity Core';
const targetArgument = process.argv.indexOf('--target-id');
const targetId =
    targetArgument >= 0 ? process.argv[targetArgument + 1] : '';
if (!targetId) throw new Error('--target-id is required.');
const versionArgument = process.argv.indexOf('--version-uid');
const expectedVersionUid =
    versionArgument >= 0
        ? process.argv[versionArgument + 1]
        : '';
if (!expectedVersionUid) {
    throw new Error('--version-uid is required.');
}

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
const getPaperObjectId = async (sizeExpression) => {
    const handler = await command('Runtime.evaluate', {
        expression: `(() => {
            const element = [...document.querySelectorAll('.joint-paper')]
                .find((candidate) => ${sizeExpression});
            const key = Object.getOwnPropertyNames(element)
                .find((name) => name.startsWith('jQuery'));
            return element[key].events.mousedown[0].handler;
        })()`,
    });
    const properties = await command('Runtime.getProperties', {
        objectId: handler.result.objectId,
    });
    return properties.internalProperties.find(
        ({ name }) => name === '[[BoundThis]]'
    ).value.objectId;
};

const identity = await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const info =
        angular.element(element).scope().ctrlr.model
            .designDefinitionInfo;
    return {
        name: info.name,
        versionUid:
            info.selectedVersionUid || info.versionUid || '',
    };
})()`);
if (identity.versionUid !== expectedVersionUid) {
    throw new Error(
        'Refusing to reset a designer that is not the saved parity fixture.'
    );
}

const mainPaper = await getPaperObjectId(
    'candidate.getBoundingClientRect().width > 1000'
);
const stencilPaper = await getPaperObjectId(
    'candidate.getBoundingClientRect().width < 500 && candidate.getBoundingClientRect().height > 1000'
);
const endResult = await command('Runtime.callFunctionOn', {
    objectId: stencilPaper,
    functionDeclaration: `function() {
        return this.model
            .getCells()
            .find(
                (cell) =>
                    cell.get('activityName') === 'EndActivity'
            )
            .toJSON();
    }`,
    returnByValue: true,
});
const endTemplate = endResult.result.value;
if (!endTemplate) throw new Error('End activity template not found.');

await command('Runtime.callFunctionOn', {
    objectId: mainPaper,
    functionDeclaration: `function(endTemplate, workflowName) {
        const start = this.model
            .getCells()
            .find(
                (cell) =>
                    cell.get('activityName') === 'StartActivity'
            );
        if (!start) throw new Error('Start activity not found.');
        const startJson = start.toJSON();
        startJson.position = { x: 100, y: 180 };
        startJson.workflowName = {
            ...(startJson.workflowName || {}),
            type: 'String',
            value: workflowName,
        };
        const endId = Atlas.Workflow.Util.generateUUID();
        const linkId = Atlas.Workflow.Util.generateUUID();
        const endJson = {
            ...endTemplate,
            id: endId,
            position: { x: 400, y: 180 },
            z: 2000002,
            name: { type: 'String', value: 'Finish 1' },
        };
        const linkJson = {
            type: 'springcm.Link',
            source: { id: startJson.id, port: 'e' },
            target: { id: endId, port: 'w' },
            router: {
                name: 'manhattan',
                args: {
                    excludeTypes: [
                        'springcm.Group',
                        'springcm.Lane',
                    ],
                },
            },
            id: linkId,
            z: 1000001,
            name: { type: 'String', value: 'Link 1' },
            vertices: [],
            description: { type: 'String', value: '' },
            attrs: {},
        };
        this.model.fromJSON({
            cells: [startJson, endJson, linkJson],
        });
        return this.model.toJSON();
    }`,
    arguments: [
        { value: endTemplate },
        { value: FIXTURE_NAME },
    ],
    returnByValue: true,
});
await new Promise((resolve) => setTimeout(resolve, 500));
await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const controller = angular.element(element).scope().ctrlr;
    controller.model.designDefinitionInfo.name =
        ${JSON.stringify(FIXTURE_NAME)};
    controller.model.buttons.save();
    return true;
})()`);
await new Promise((resolve) => setTimeout(resolve, 2000));
const summary = await command('Runtime.callFunctionOn', {
    objectId: mainPaper,
    functionDeclaration: `function() {
        return this.model.toJSON().cells.map((cell) => ({
            id: cell.id,
            type: cell.type,
            activityName: cell.activityName || null,
            name: cell.name?.value || '',
            source: cell.source?.id || null,
            target: cell.target?.id || null,
            output: cell.output?.value || null,
        }));
    }`,
    returnByValue: true,
});
console.log(
    JSON.stringify(
        {
            fixture: identity,
            cells: summary.result.value,
        },
        null,
        2
    )
);
socket.close();
