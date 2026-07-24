import { writeFile } from 'node:fs/promises';

const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const TARGET_PATH = '/atlas/workflow';
const clickArgument = process.argv.indexOf('--click');
const clickText =
    clickArgument >= 0 ? process.argv[clickArgument + 1] : '';
const screenshotArgument = process.argv.indexOf('--screenshot');
const screenshotPath =
    screenshotArgument >= 0
        ? process.argv[screenshotArgument + 1]
        : '';
const preserveOverlay = process.argv.includes('--preserve-overlay');
const includePanelText = process.argv.includes(
    '--include-panel-text'
);
const targetArgument = process.argv.indexOf('--target-id');
const requestedTargetId =
    targetArgument >= 0 ? process.argv[targetArgument + 1] : '';

const targets = await (await fetch(`${DEBUG_URL}/json/list`)).json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        (!requestedTargetId ||
            candidate.id === requestedTargetId) &&
        candidate.url.includes(TARGET_PATH) &&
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
await new Promise((resolve) => setTimeout(resolve, 2000));
if (clickText) {
    const clickTarget = await command('Runtime.evaluate', {
        expression: `(() => {
            if (!${preserveOverlay}) {
                document.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        code: 'Escape',
                        keyCode: 27,
                        which: 27,
                        bubbles: true,
                    })
                );
            }
            const expected = ${JSON.stringify(clickText)};
            const deepQueryAll = (root, selector) => {
                const matches = [...root.querySelectorAll(selector)];
                for (const element of root.querySelectorAll('*')) {
                    if (element.shadowRoot) {
                        matches.push(
                            ...deepQueryAll(element.shadowRoot, selector)
                        );
                    }
                }
                return matches;
            };
            const matches = deepQueryAll(
                document,
                'a, button, li, svg g, svg text, [role="button"], [role="tab"], [role="option"], [role="menuitem"]'
            ).filter(
                (element) =>
                    element.getBoundingClientRect().width > 0 &&
                    element.getBoundingClientRect().height > 0 &&
                    (
                        element.innerText ||
                        element.textContent ||
                        ''
                    )
                        .replace(/\\s+/g, ' ')
                        .trim() ===
                        expected.replace(/\\s+/g, ' ').trim()
            );
            if (matches.length !== 1) {
                throw new Error(
                    'Expected one control named ' +
                        expected +
                        '; found ' +
                        matches.length +
                        '.'
                );
            }
            const bounds = matches[0].getBoundingClientRect();
            return {
                x: bounds.x + bounds.width / 2,
                y: bounds.y + bounds.height / 2,
            };
        })()`,
        returnByValue: true,
    });
    if (clickTarget.exceptionDetails) {
        throw new Error(
            clickTarget.exceptionDetails.exception?.description ||
                clickTarget.exceptionDetails.text
        );
    }
    const { x, y } = clickTarget.result.value;
    await command('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        buttons: 1,
        clickCount: 1,
    });
    await command('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        buttons: 0,
        clickCount: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 1000));
}
const evaluated = await command('Runtime.evaluate', {
    expression: `(() => {
        const urlShape = (rawUrl) => {
            const url = new URL(rawUrl, location.href);
            return {
                origin:
                    url.origin === location.origin
                        ? 'same-origin'
                        : url.origin,
                pathname: url.pathname,
                queryKeys: [...url.searchParams.keys()].sort(),
            };
        };
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.width > 0 && bounds.height > 0;
        };
        const deepQueryAll = (root, selector) => {
            const matches = [...root.querySelectorAll(selector)];
            for (const element of root.querySelectorAll('*')) {
                if (element.shadowRoot) {
                    matches.push(
                        ...deepQueryAll(element.shadowRoot, selector)
                    );
                }
            }
            return matches;
        };
        const cleanText = (value, limit = 160) => {
            const text = String(value || '').trim().slice(0, limit);
            if (
                text.includes('profile menu') ||
                /[^\\s@]+@[^\\s@]+\\.[^\\s@]+/.test(text)
            ) {
                return '[account control]';
            }
            return text;
        };
        return {
            location: urlShape(location.href),
            title: document.title,
            bodyHasStartWorkflow:
                document.body.innerText.includes('Start Workflow'),
            angularControllers: [
                ...document.querySelectorAll('[ng-controller]'),
            ].map((element) => {
                const declaration =
                    element.getAttribute('ng-controller') || '';
                const alias = declaration.split(/\s+as\s+/i)[1];
                const scope = globalThis.angular
                    ?.element(element)
                    .scope?.();
                const angularElement =
                    globalThis.angular?.element(element);
                const controller =
                    angularElement?.controller?.() ||
                    (alias ? scope?.[alias] : null);
                let configurationService = null;
                try {
                    configurationService = angularElement
                        ?.injector?.()
                        .get('workflowConfigurationService');
                } catch {}
                return {
                    declaration,
                    controllerType: typeof controller,
                    controllerName:
                        controller?.constructor?.name || '',
                    scopeKeys: Object.keys(scope || {})
                        .filter(
                            (key) =>
                                !key.startsWith('$') &&
                                !/email|user|account/i.test(key)
                        )
                        .sort(),
                    controllerKeys: Object.keys(controller || {})
                        .filter(
                            (key) =>
                                !/email|user|account/i.test(key)
                        )
                        .sort(),
                    controllerOwnPropertyNames:
                        Object.getOwnPropertyNames(
                            controller || {}
                        )
                            .filter(
                                (key) =>
                                    !/email|user|account/i.test(key)
                            )
                            .sort(),
                    controllerPrototypeKeys: controller
                        ? Object.getOwnPropertyNames(
                              Object.getPrototypeOf(controller)
                          )
                              .filter(
                                  (key) =>
                                      key !== 'constructor' &&
                                      !/email|user|account/i.test(
                                          key
                                      )
                              )
                              .sort()
                        : [],
                    actionContracts: Array.isArray(
                        controller?.configActions
                    )
                        ? controller.configActions.map(
                              (action) => ({
                                  keys: Object.keys(action).sort(),
                                  id: action.id || '',
                                  label: action.label || '',
                                  enabled:
                                      typeof action.enabledFn ===
                                      'function'
                                          ? action.enabledFn()
                                          : null,
                                  selected:
                                      typeof action.selectedFn ===
                                      'function'
                                          ? action.selectedFn()
                                          : null,
                                  selectedFnSource:
                                      typeof action.selectedFn ===
                                      'function'
                                          ? String(
                                                action.selectedFn
                                            ).slice(0, 2000)
                                          : '',
                              })
                          )
                        : [],
                    startWorkflowArity:
                        controller?.startWorkflow?.length ?? null,
                    startWorkflowSource:
                        typeof controller?.startWorkflow ===
                        'function'
                            ? String(
                                  controller.startWorkflow
                              ).slice(0, 4000)
                            : '',
                    viewModelKeys: Object.keys(
                        controller?.viewModel || {}
                    ).sort(),
                    selectedParityDefinition:
                        /^DSDebug Parity(?:\b|[-_:])/i.test(
                            controller?.viewModel
                                ?.SelectedWorkflowDefinition
                                ?.Name || ''
                        )
                            ? {
                                  name:
                                      controller.viewModel
                                          .SelectedWorkflowDefinition
                                          .Name,
                                  definitionUid:
                                      controller.viewModel
                                          .SelectedWorkflowDefinition
                                          .DefinitionUid || '',
                                  keys: Object.keys(
                                      controller.viewModel
                                          .SelectedWorkflowDefinition
                                  ).sort(),
                              }
                            : null,
                    selectedDefinitionType:
                        typeof controller?.viewModel
                            ?.SelectedWorkflowDefinition,
                    selectedDefinitionKeys: Object.keys(
                        controller?.viewModel
                            ?.SelectedWorkflowDefinition || {}
                    ).sort(),
                    startWorkflowInfoKeys: Object.keys(
                        controller?.viewModel
                            ?.StartWorkflowInfo || {}
                    ).sort(),
                    isStartingWorkflow:
                        controller?.isStartingWorkflow === true,
                    configurationServiceKeys: Object.keys(
                        configurationService || {}
                    ).sort(),
                };
            }),
            panelText: ${includePanelText}
                ? deepQueryAll(document, '[role="tab"]')
                      .filter(visible)
                      .map((element) => ({
                          title: cleanText(element.innerText),
                          text: cleanText(
                              element.parentElement?.innerText,
                              1200
                          ),
                      }))
                : [],
            frames: [...document.querySelectorAll('iframe')].map(
                (frame) => ({
                    source: frame.src ? urlShape(frame.src) : null,
                    accessible: Boolean(frame.contentDocument),
                })
            ),
            canvasLabels: deepQueryAll(
                document,
                'svg text, svg [model-id], svg .joint-cell'
            )
                .filter(visible)
                .map((element) =>
                    cleanText(
                        element.textContent ||
                            element.getAttribute('model-id')
                    )
                )
                .filter(Boolean),
            dialogs: deepQueryAll(
                document,
                '[role="dialog"], .modal, .ui-dialog'
            )
                .filter(visible)
                .map((element) => {
                    const bounds = element.getBoundingClientRect();
                    const style = getComputedStyle(element);
                    return {
                        tag: element.tagName,
                        role: element.getAttribute('role') || '',
                        id: element.id || '',
                        classNames: [...element.classList],
                        bounds: {
                            x: Math.round(bounds.x),
                            y: Math.round(bounds.y),
                            width: Math.round(bounds.width),
                            height: Math.round(bounds.height),
                        },
                        display: style.display,
                        visibility: style.visibility,
                        opacity: style.opacity,
                        ariaHidden:
                            element.getAttribute('aria-hidden') || '',
                        text: cleanText(element.innerText),
                    };
                }),
            controls: deepQueryAll(
                document,
                'a, button, input, select, textarea, [role="button"], [role="tab"], [role="option"], [role="menuitem"]'
            )
                .filter(visible)
                .map((element) => {
                    const bounds = element.getBoundingClientRect();
                    const hit = document.elementFromPoint(
                        bounds.x + bounds.width / 2,
                        bounds.y + bounds.height / 2
                    );
                    return {
                        tag: element.tagName,
                        type: element.getAttribute('type') || '',
                        name: element.getAttribute('name') || '',
                        id: element.id || '',
                        role: element.getAttribute('role') || '',
                        classNames: [...element.classList],
                        ariaLabel:
                            element.getAttribute('aria-label') || '',
                        title: element.title || '',
                        ngClick:
                            element.getAttribute('ng-click') || '',
                        dataAction:
                            element.getAttribute('data-action') || '',
                        disabled:
                            element.disabled === true ||
                            element.getAttribute('aria-disabled') ===
                                'true',
                        checked:
                            element.type === 'checkbox'
                                ? element.checked
                                : null,
                        bounds: {
                            x: Math.round(bounds.x),
                            y: Math.round(bounds.y),
                            width: Math.round(bounds.width),
                            height: Math.round(bounds.height),
                        },
                        hitTag: hit?.tagName || '',
                        hitText: cleanText(
                            hit?.innerText || hit?.textContent
                        ),
                        structure: [
                            'Activity',
                            'Configuration',
                            'Start Workflow',
                        ].includes(
                            (element.innerText || '').trim()
                        ) ||
                        element
                            .getAttribute('name')
                            ?.startsWith('row-checkbox-')
                            ? element.parentElement?.outerHTML.slice(
                                  0,
                                  2000
                              ) || ''
                            : '',
                        eventTypes: [
                            'Activity',
                            'Configuration',
                        ].includes(
                            (element.innerText || '').trim()
                        )
                            ? [
                                  ...new Set(
                                      [
                                          element,
                                          element.parentElement,
                                          element.parentElement
                                              ?.parentElement,
                                      ].flatMap((candidate) =>
                                          Object.keys(
                                              globalThis.jQuery?._data?.(
                                                  candidate,
                                                  'events'
                                              ) || {}
                                          )
                                      )
                                  ),
                              ]
                            : [],
                        text: cleanText(
                            element.innerText ||
                            element.getAttribute('aria-label') ||
                            element.title ||
                            ''
                        ),
                    };
                }),
            forms: [...document.forms].map((form) => ({
                method: form.method,
                action: urlShape(form.action),
                fields: [...form.elements].map((element) => ({
                    tag: element.tagName,
                    type: element.type || '',
                    name: element.name || '',
                })),
            })),
            links: [...document.querySelectorAll('a[href]')]
                .filter(visible)
                .map((link) => ({
                    href: urlShape(link.href),
                    text: cleanText(
                        link.innerText ||
                        link.getAttribute('aria-label') ||
                        ''
                    ),
                })),
            workflowCreationChoices: deepQueryAll(
                document,
                'a, button, li, [role="option"], [role="menuitem"]'
            )
                .filter(visible)
                .filter((element) =>
                    ['Advanced Workflow', 'Use a Template'].includes(
                        element.innerText.trim()
                    )
                )
                .map((element) => ({
                    tag: element.tagName,
                    role: element.getAttribute('role') || '',
                    href: element.href
                        ? urlShape(element.href)
                        : null,
                    text: element.innerText.trim(),
                    html: element.outerHTML.slice(0, 1200),
                })),
            resources: performance
                .getEntriesByType('resource')
                .map((entry) => urlShape(entry.name))
                .filter(
                    (resource, index, all) =>
                        all.findIndex(
                            (candidate) =>
                                candidate.origin === resource.origin &&
                                candidate.pathname === resource.pathname &&
                                candidate.queryKeys.join(',') ===
                                    resource.queryKeys.join(',')
                        ) === index
                ),
            endpointCandidates: [
                ...new Set(
                    [...document.scripts]
                        .flatMap((script) =>
                            [
                                script.src,
                                ...(script.textContent.match(
                                    /(?:\\/atlas)?\\/workflow\\/[A-Za-z][A-Za-z0-9/_-]*/g
                                ) || []),
                            ].filter(Boolean)
                        )
                        .map((candidate) =>
                            urlShape(candidate).pathname
                        )
                ),
            ].sort(),
            workflowStringLiterals: [
                ...new Set(
                    [...document.scripts]
                        .flatMap((script) =>
                            script.textContent.match(
                                /["'][^"'\\n]{0,120}(?:Workflow|Definition|Instance|Execute|Start|Run|Publish|Revision)[^"'\\n]{0,120}["']/gi
                            ) || []
                        )
                        .map((value) =>
                            value.slice(1, -1).trim()
                        )
                        .filter(
                            (value) =>
                                value.length > 0 &&
                                value.length <= 180 &&
                                !value.includes('@')
                        )
                ),
            ].sort(),
        };
    })()`,
    returnByValue: true,
});
if (screenshotPath) {
    const screenshot = await command('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
    });
    await writeFile(
        screenshotPath,
        Buffer.from(screenshot.data, 'base64'),
        { flag: 'w' }
    );
}
socket.close();
if (evaluated.exceptionDetails) {
    throw new Error(
        evaluated.exceptionDetails.exception?.description ||
            evaluated.exceptionDetails.text
    );
}
console.log(JSON.stringify(evaluated.result.value, null, 2));
