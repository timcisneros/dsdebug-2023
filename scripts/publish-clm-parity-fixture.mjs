const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const FIXTURE_NAME =
    process.env.DSDEBUG_CLM_PARITY_WORKFLOW ||
    'DSDebug Parity Core';
const argument = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : '';
};
const targetId = argument('--target-id');
const expectedVersionUid = argument('--version-uid');
if (!targetId || !expectedVersionUid) {
    throw new Error('--target-id and --version-uid are required.');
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

const contract = await evaluate(`(async () => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const controller = angular.element(element).scope().ctrlr;
    const graph = JSON.parse(
        await controller.model.buttons.exportAsJson()
    );
    const info = controller.model.designDefinitionInfo;
    return {
        name: info.name,
        versionUid:
            info.selectedVersionUid || info.versionUid || '',
        cells: graph.cells.map((cell) => ({
            type: cell.type,
            activityName: cell.activityName || null,
            source: cell.source?.id || null,
            target: cell.target?.id || null,
            output: cell.output?.value || null,
        })),
    };
})()`);
if (contract.versionUid !== expectedVersionUid) {
    throw new Error('The selected workflow version does not match.');
}
const activityNames = contract.cells
    .map((cell) => cell.activityName)
    .filter(Boolean)
    .sort();
const links = contract.cells.filter(
    (cell) => cell.type === 'springcm.Link'
);
if (
    JSON.stringify(activityNames) !==
        JSON.stringify(['EndActivity', 'StartActivity']) ||
    links.length !== 1 ||
    links[0].output !== null
) {
    throw new Error(
        'Refusing to publish: the fixture is not the safe Start→End graph.'
    );
}

await evaluate(`(() => {
    const element = document.querySelector(
        '[ng-controller^="workflowDesignerController"]'
    );
    const controller = angular.element(element).scope().ctrlr;
    controller.model.designDefinitionInfo.name =
        ${JSON.stringify(FIXTURE_NAME)};
    controller.model.buttons.publish(
        ${JSON.stringify(expectedVersionUid)}
    );
    return true;
})()`);

let status;
for (let attempt = 0; attempt < 160; attempt += 1) {
    status = await evaluate(`(() => {
        const element = document.querySelector(
            '[ng-controller^="workflowDesignerController"]'
        );
        const model = angular.element(element).scope().ctrlr.model;
        const source =
            typeof model.workflowVersions === 'function'
                ? model.workflowVersions()
                : model.workflowVersions;
        const versions = Array.isArray(source)
            ? source
            : Array.isArray(source?.items)
              ? source.items
              : Object.values(source || {}).filter(
                    (candidate) =>
                        candidate &&
                        typeof candidate === 'object'
                );
        const version = versions.find(
            (candidate) =>
                (candidate.Uid || candidate.uid) ===
                ${JSON.stringify(expectedVersionUid)}
        );
        return {
            name: model.designDefinitionInfo.name,
            status:
                version?.Status ?? version?.status ?? null,
            published:
                version?.IsPublishedVersion === true ||
                version?.isPublishedVersion === true,
            revisionCount:
                (
                    version?.Revisions ||
                    version?.revisions ||
                    []
                ).length,
        };
    })()`);
    if (status.published && status.status) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (attempt === 159) {
        throw new Error('The parity fixture was not published.');
    }
}
console.log(JSON.stringify({ contract, status }, null, 2));
socket.close();
