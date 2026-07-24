const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const targetIndex = process.argv.indexOf('--target-id');
const targetId =
    targetIndex >= 0 ? process.argv[targetIndex + 1] : '';
if (!targetId) throw new Error('--target-id is required.');

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.id === targetId &&
        candidate.type === 'page' &&
        candidate.url.includes(
            '/atlas/workflow/monitorworkflowactivity'
        ) &&
        candidate.webSocketDebuggerUrl
);
if (!target) throw new Error('CLM workflow monitor target not found.');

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
        const element = document.querySelector(
            '[ng-controller^="monitorWorkflowActivityController"]'
        );
        if (!element) {
            throw new Error(
                'Workflow monitor controller was not found.'
            );
        }
        const angularElement = angular.element(element);
        const controller = angularElement.scope().ctrlr;
        const service = angularElement
            .injector()
            .get('monitorWorkflowActivityService');
        const instance = controller.model.instance;
        const rawDefinition =
            controller.model.executionViewDesignerDefinition ||
            controller.model.processViewDesignerDefinition;
        const definition =
            typeof rawDefinition === 'string'
                ? JSON.parse(rawDefinition)
                : rawDefinition;
        const cells = definition?.cells || [];
        const clean = (value) =>
            String(value || '')
                .replace(
                    /[^\\s@]+@[^\\s@]+\\.[^\\s@]+/g,
                    '[account]'
                )
                .replace(
                    /([?&])[^=&#\\s]+=[^&#\\s]*/g,
                    '$1[parameter]'
                )
                .slice(0, 1200);
        const diagnostics = (value, path = [], output = []) => {
            if (
                output.length >= 100 ||
                value === null ||
                value === undefined
            ) {
                return output;
            }
            if (
                typeof value !== 'object' &&
                path.some((segment) =>
                    /ActivityHistories|Output/i.test(
                        String(segment)
                    )
                )
            ) {
                output.push({
                    path: path.join('.'),
                    value: clean(value),
                });
                return output;
            }
            if (Array.isArray(value)) {
                value.forEach((child, index) =>
                    diagnostics(child, [...path, index], output)
                );
                return output;
            }
            if (typeof value === 'object') {
                for (const [key, child] of Object.entries(value)) {
                    if (/variables|variablevalues/i.test(key)) continue;
                    if (
                        typeof child !== 'object' &&
                        /error|exception|message|status|description|info|reason/i.test(
                            key
                        )
                    ) {
                        output.push({
                            path: [...path, key].join('.'),
                            value: clean(child),
                        });
                    } else {
                        diagnostics(child, [...path, key], output);
                    }
                }
            }
            return output;
        };
        const steps = [];
        for (const cell of cells) {
            if (!cell.activityUid) continue;
            const response = await service.loadStepDetails(
                instance.Uid,
                cell.activityUid
            );
            let detail = null;
            if (response?.activityDetail) {
                try {
                    detail = JSON.parse(response.activityDetail);
                } catch {
                    detail = null;
                }
            }
            steps.push({
                activityName: cell.activityName || '',
                name: clean(cell.name?.value || ''),
                activityUid: cell.activityUid,
                requestSucceeded: response?.success === true,
                detailKeys:
                    detail && typeof detail === 'object'
                        ? Object.keys(detail)
                        : [],
                diagnostics: diagnostics(detail),
            });
        }
        return {
            format: 'dsdebug.clm-workflow-instance-contract',
            version: 1,
            instance: {
                uid: instance.Uid,
                name: clean(instance.Name),
                status: clean(instance.Status),
                info: clean(instance.Info),
            },
            steps,
        };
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
console.log(JSON.stringify(evaluated.result.value, null, 2));
