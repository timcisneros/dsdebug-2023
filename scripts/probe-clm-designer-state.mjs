const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const targetArgument = process.argv.indexOf('--target-id');
const requestedTargetId =
    targetArgument >= 0 ? process.argv[targetArgument + 1] : '';
const includeGraph = process.argv.includes('--graph');

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        candidate.url.includes('/atlas/workflow/designer') &&
        (!requestedTargetId || candidate.id === requestedTargetId) &&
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
        const injector = angular
            .element(
                document.querySelector('[ng-controller]') ||
                document.body
            )
            .injector();
        const modelService = injector.get(
            'workflowPropertiesModelService'
        );
        const model =
            typeof modelService.getModel === 'function'
                ? modelService.getModel()
                : modelService.model || {};
        const paperElement = [...document.querySelectorAll(
            '.joint-paper'
        )].find(
            (candidate) =>
                candidate.getBoundingClientRect().width > 1000
        );
        const key = paperElement
            ? Object.getOwnPropertyNames(paperElement).find(
                  (name) => name.startsWith('jQuery')
              )
            : null;
        const handler =
            key &&
            paperElement[key]?.events?.mousedown?.[0]?.handler;
        const mainControllerElement = document.querySelector(
            '[ng-controller^="workflowDesignerController"]'
        );
        const mainController = mainControllerElement
            ? angular.element(mainControllerElement).scope().ctrlr
            : null;
        return {
            title: document.title,
            location: {
                pathname: location.pathname,
                queryKeys: [
                    ...new URL(location.href).searchParams.keys()
                ],
            },
            modelKeys: Object.keys(model || {}).sort(),
            modelServiceKeys: Object.keys(modelService || {}).sort(),
            modelIdentity: Object.fromEntries(
                Object.entries(model || {}).filter(
                    ([key, value]) =>
                        /(?:definition|version|revision|workflow|account).*?(?:id|uid|name)?$/i.test(
                            key
                        ) &&
                        ['string', 'number', 'boolean'].includes(
                            typeof value
                        )
                )
            ),
            controllers: [
                ...document.querySelectorAll('[ng-controller]')
            ].map((element) => {
                const scope = angular.element(element).scope();
                const alias = (
                    element.getAttribute('ng-controller') || ''
                ).split(' as ')[1];
                const controller = alias ? scope?.[alias] : null;
                const own = Object.fromEntries(
                    Object.entries(controller || scope || {}).filter(
                        ([key, value]) =>
                            /(?:definition|version|revision|workflow|design)/i.test(
                                key
                            ) &&
                            ['string', 'number', 'boolean'].includes(
                                typeof value
                            )
                    )
                );
                return {
                    controller:
                        element.getAttribute('ng-controller'),
                    scopeKeys: Object.keys(scope || {})
                        .filter((key) => !key.startsWith('$'))
                        .sort(),
                    controllerKeys: Object.keys(controller || {})
                        .sort(),
                    controllerModelKeys: Object.keys(
                        controller?.model || {}
                    ).sort(),
                    controllerModelIdentity: Object.fromEntries(
                        Object.entries(
                            controller?.model || {}
                        ).filter(
                            ([key, value]) =>
                                /(?:definition|version|revision|workflow|design)/i.test(
                                    key
                                ) &&
                                [
                                    'string',
                                    'number',
                                    'boolean',
                                ].includes(typeof value)
                        )
                    ),
                    designDefinitionInfo:
                        controller?.model?.designDefinitionInfo &&
                        typeof controller.model
                            .designDefinitionInfo === 'object'
                            ? Object.fromEntries(
                                  Object.entries(
                                      controller.model
                                          .designDefinitionInfo
                                  ).filter(([, value]) =>
                                      [
                                          'string',
                                          'number',
                                          'boolean',
                                      ].includes(typeof value)
                                  )
                              )
                            : null,
                    identity: own,
                };
            }),
            handlerType: typeof handler,
            graph: ${includeGraph}
                ? await mainController.model.buttons.exportAsJson()
                : null,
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
