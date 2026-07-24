import { readFile } from 'node:fs/promises';
import {
    assertParityDefinition,
    isParityDefinition,
    normalizeWorkflowInstances,
    resolveParityDefinition,
    validateParityScenario,
} from '../src/utils/clmParityRunner.js';

const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const WORKFLOW_PATH = '/atlas/workflow';
const argumentsList = process.argv.slice(2);
const mode = argumentsList[0] || 'list';
const argument = (name, fallback = '') => {
    const index = argumentsList.indexOf(name);
    return index >= 0 ? argumentsList[index + 1] : fallback;
};

const getTargets = async () =>
    (await (await fetch(`${DEBUG_URL}/json/list`)).json());
const getWorkflowTarget = async () =>
    (await getTargets()).find(
        (target) =>
            target.type === 'page' &&
            new URL(target.url).pathname === WORKFLOW_PATH &&
            target.webSocketDebuggerUrl
    );

const connect = async (target) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    let commandId = 0;
    const pending = new Map();
    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        if (!message.id) return;
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) {
            request.reject(new Error(message.error.message));
        } else {
            request.resolve(message.result);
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
    return { socket, command, evaluate };
};

const waitForTargetReady = async (targetId) => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
        const target = (await getTargets()).find(
            (candidate) => candidate.id === targetId
        );
        if (target?.webSocketDebuggerUrl) {
            const connection = await connect(target);
            const ready = await connection.evaluate(
                'document.readyState'
            );
            if (ready === 'complete' || ready === 'interactive') {
                return { target, connection };
            }
            connection.socket.close();
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('The CLM runner page did not become ready.');
};

const listDefinitions = async (connection) =>
    connection.evaluate(`(async () => {
        const request = performance
            .getEntriesByType('resource')
            .map((entry) => entry.name)
            .find((url) =>
                url.includes('/workflow/DefinitionList')
            );
        if (!request) {
            throw new Error(
                'The workflow definition request was not found.'
            );
        }
        const response = await fetch(request, {
            credentials: 'same-origin',
        });
        if (!response.ok) {
            throw new Error(
                'DefinitionList returned ' + response.status + '.'
            );
        }
        const payload = await response.json();
        const items = JSON.parse(payload.items || '[]');
        return items.map((item) => ({
            definitionUid: item.DefinitionUid,
            name: item.Name,
            published: item.IsPublished === true,
            versionUid: item.VersionUid,
            workflowType: item.WorkflowType,
            startUrl: item.StartUrl,
            designerUrl: item.DesignerUrl,
            suspended: item.IsLatestRevisionSuspended === true,
        }));
    })()`);

const createTarget = async (url) => {
    const response = await fetch(
        `${DEBUG_URL}/json/new?${encodeURIComponent(url)}`,
        { method: 'PUT' }
    );
    if (!response.ok) {
        throw new Error(
            `Unable to create runner browser target (${response.status}).`
        );
    }
    return response.json();
};

const delay = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));

const waitFor = async (operation, message, timeoutMs = 30000) => {
    const startedAt = Date.now();
    let lastError;
    while (Date.now() - startedAt < timeoutMs) {
        try {
            const result = await operation();
            if (result) return result;
        } catch (error) {
            lastError = error;
        }
        await delay(250);
    }
    throw new Error(
        `${message}${lastError ? ` (${lastError.message})` : ''}`
    );
};

const dispatchClick = async (connection, point) => {
    await connection.command('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: point.x,
        y: point.y,
        button: 'left',
        buttons: 1,
        clickCount: 1,
    });
    await connection.command('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: point.x,
        y: point.y,
        button: 'left',
        buttons: 0,
        clickCount: 1,
    });
};

const openStartSurfaceFromWorkflowList = async (
    connection,
    definition
) => {
    const definitionUid = JSON.stringify(definition.definitionUid);
    const existingDialog = await connection.evaluate(`(() => {
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            let current = element;
            while (current) {
                const style = getComputedStyle(current);
                if (
                    style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    Number(style.opacity) === 0
                ) return false;
                current =
                    current.parentElement ||
                    current.getRootNode()?.host ||
                    null;
            }
            return bounds.width > 0 && bounds.height > 0;
        };
        return [...document.querySelectorAll(
            '[role="dialog"], .modal, .ui-dialog'
        )].some(
            (element) =>
                visible(element) &&
                /Start Workflow/i.test(element.innerText || '')
        );
    })()`);
    if (existingDialog) {
        return {
            connection,
            source: 'configuration-action',
            createdTarget: null,
        };
    }
    const staleDialog = await connection.evaluate(`(() => {
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            let current = element;
            while (current) {
                const style = getComputedStyle(current);
                if (
                    style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    Number(style.opacity) === 0
                ) return false;
                current =
                    current.parentElement ||
                    current.getRootNode()?.host ||
                    null;
            }
            return bounds.width > 0 && bounds.height > 0;
        };
        return [...document.querySelectorAll(
            '[role="dialog"], .modal, .ui-dialog'
        )].some(
            (element) =>
                visible(element) &&
                !(element.innerText || '').trim()
        );
    })()`);
    if (staleDialog) {
        throw new Error(
            'The workflow list contains an empty start dialog. Dismiss it in CLM before running this scenario; the parity runner will not reload or navigate the authenticated tab.'
        );
    }
    const configurationPoint = await connection.evaluate(`(() => {
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            let current = element;
            while (current) {
                const style = getComputedStyle(current);
                if (
                    style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    Number(style.opacity) === 0
                ) return false;
                current =
                    current.parentElement ||
                    current.getRootNode()?.host ||
                    null;
            }
            return bounds.width > 0 && bounds.height > 0;
        };
        const exactText = (text) =>
            [...document.querySelectorAll(
                'a, button, [role="tab"], [role="button"]'
            )].find(
                (element) =>
                    visible(element) &&
                    element.textContent.trim() === text
            );
        const checkbox = document.querySelector(
            '[name="row-checkbox-' + ${definitionUid} + '"]'
        );
        if (!checkbox) {
            const configuration = exactText('Configuration');
            if (!configuration) return false;
            const bounds = configuration.getBoundingClientRect();
            return {
                x: bounds.x + bounds.width / 2,
                y: bounds.y + bounds.height / 2,
            };
        }
        return null;
    })()`);
    if (configurationPoint) {
        await dispatchClick(connection, configurationPoint);
        await delay(500);
        const switched = await connection.evaluate(`Boolean(
            document.querySelector(
                '[name="row-checkbox-' + ${definitionUid} + '"]'
            )
        )`);
        if (!switched) {
            await connection.evaluate(`(() => {
                const configuration = [
                    ...document.querySelectorAll(
                        'button, [role="tab"]'
                    ),
                ].find(
                    (element) =>
                        element.textContent.trim() ===
                        'Configuration'
                );
                configuration?.focus();
                return Boolean(configuration);
            })()`);
            await connection.command('Input.dispatchKeyEvent', {
                type: 'rawKeyDown',
                key: 'Enter',
                code: 'Enter',
                windowsVirtualKeyCode: 13,
            });
            await connection.command('Input.dispatchKeyEvent', {
                type: 'keyUp',
                key: 'Enter',
                code: 'Enter',
                windowsVirtualKeyCode: 13,
            });
        }
    }
    await waitFor(
        () =>
            connection.evaluate(`Boolean(
                document.querySelector(
                    '[name="row-checkbox-' + ${definitionUid} + '"]'
                )
            )`),
        'The workflow definition row could not be found.'
    );
    await connection.evaluate(`(() => {
        const element = document.querySelector(
            '[ng-controller^="workflowConfigurationController"]'
        );
        const controller =
            angular.element(element).controller();
        controller.viewModel.SelectedWorkflowDefinition = {
            DefinitionUid:
                ${JSON.stringify(definition.definitionUid)},
            Name: ${JSON.stringify(definition.name)},
            IsPublished: ${definition.published === true},
            VersionUid:
                ${JSON.stringify(definition.versionUid || '')},
            ApprovalWorkflowStartUrl: null,
            IsApproval: false,
            IsApprovalTemplate: false,
        };
        const checkbox = document.querySelector(
            '[name="row-checkbox-' + ${definitionUid} + '"]'
        );
        if (checkbox) checkbox.checked = true;
        angular.element(element).scope().$applyAsync();
        return (
            controller.viewModel.SelectedWorkflowDefinition
                .DefinitionUid ===
            ${JSON.stringify(definition.definitionUid)}
        );
    })()`);
    await delay(500);
    return {
        connection,
        source: 'configuration-controller',
        createdTarget: null,
    };
};

const openStartSurface = async (connection, definition) => {
    if (!definition.startUrl) {
        return openStartSurfaceFromWorkflowList(
            connection,
            definition
        );
    }
    const createdTarget = await createTarget(definition.startUrl);
    const ready = await waitForTargetReady(createdTarget.id);
    return {
        connection: ready.connection,
        source: 'start-url',
        createdTarget,
    };
};

const getStartFormContract = async (connection) =>
    connection.evaluate(`(() => {
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            let current = element;
            while (current) {
                const style = getComputedStyle(current);
                if (
                    style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    Number(style.opacity) === 0
                ) return false;
                current =
                    current.parentElement ||
                    current.getRootNode()?.host ||
                    null;
            }
            return bounds.width > 0 && bounds.height > 0;
        };
        const clean = (value) =>
            String(value || '')
                .replace(
                    /[^\\s@]+@[^\\s@]+\\.[^\\s@]+/g,
                    '[account]'
                )
                .trim()
                .slice(0, 200);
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
        const visibleDialog = [
            ...document.querySelectorAll(
                '[role="dialog"], .modal, .ui-dialog'
            ),
        ].find(
            (element) =>
                visible(element) &&
                /Start Workflow/i.test(element.innerText || '')
        );
        const root = visibleDialog || document;
        return {
            pathname: location.pathname,
            queryKeys: [...new URL(location.href).searchParams.keys()],
            source: visibleDialog ? 'dialog' : 'page',
            controls: [
                ...deepQueryAll(
                    root,
                    'input, select, textarea, button, [role="button"], [role="combobox"]'
                ),
            ]
                .filter(visible)
                .map((element) => ({
                    tag: element.tagName,
                    type: element.getAttribute('type') || '',
                    name: element.getAttribute('name') || '',
                    id: element.id || '',
                    role: element.getAttribute('role') || '',
                    label: clean(
                        element.labels?.[0]?.innerText ||
                        element.getAttribute('aria-label') ||
                        element.placeholder ||
                        element.innerText ||
                        element.title
                    ),
                    required:
                        element.required ||
                        element.getAttribute('aria-required') === 'true',
                })),
        };
    })()`);

const setScenarioInputs = async (connection, inputs) =>
    connection.evaluate(`(() => {
        const inputs = ${JSON.stringify(inputs)};
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            let current = element;
            while (current) {
                const style = getComputedStyle(current);
                if (
                    style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    Number(style.opacity) === 0
                ) return false;
                current =
                    current.parentElement ||
                    current.getRootNode()?.host ||
                    null;
            }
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
        const candidates = deepQueryAll(
            document,
            'input, select, textarea'
        ).filter(visible);
        const applied = [];
        for (const [selector, value] of Object.entries(inputs)) {
            const element =
                document.getElementById(selector) ||
                candidates.find(
                    (candidate) =>
                        candidate.getAttribute('name') === selector
                ) ||
                candidates.find(
                    (candidate) =>
                        candidate.labels?.[0]?.innerText.trim() ===
                            selector ||
                        candidate.getAttribute('aria-label') ===
                            selector ||
                        candidate.id === selector
                );
            if (!element) {
                throw new Error(
                    "Scenario input '" + selector + "' was not found."
                );
            }
            if (
                element.type === 'checkbox' ||
                element.type === 'radio'
            ) {
                element.checked = value === true;
            } else {
                element.value = String(value);
            }
            element.dispatchEvent(
                new Event('input', { bubbles: true })
            );
            element.dispatchEvent(
                new Event('change', { bubbles: true })
            );
            applied.push(selector);
        }
        return applied;
    })()`);

const submitStartForm = async (connection) =>
    connection.evaluate(`(() => {
        const visible = (element) => {
            const bounds = element.getBoundingClientRect();
            let current = element;
            while (current) {
                const style = getComputedStyle(current);
                if (
                    style.display === 'none' ||
                    style.visibility === 'hidden' ||
                    Number(style.opacity) === 0
                ) return false;
                current =
                    current.parentElement ||
                    current.getRootNode()?.host ||
                    null;
            }
            return bounds.width > 0 && bounds.height > 0;
        };
        const visibleDialog = [
            ...document.querySelectorAll(
                '[role="dialog"], .modal, .ui-dialog'
            ),
        ].find(
            (element) =>
                visible(element) &&
                /Start Workflow/i.test(element.innerText || '')
        );
        const root = visibleDialog || document;
        const deepQueryAll = (queryRoot, selector) => {
            const matches = [...queryRoot.querySelectorAll(selector)];
            for (const element of queryRoot.querySelectorAll('*')) {
                if (element.shadowRoot) {
                    matches.push(
                        ...deepQueryAll(element.shadowRoot, selector)
                    );
                }
            }
            return matches;
        };
        const candidates = deepQueryAll(
            root,
                'button, input[type="submit"], [role="button"]'
        ).filter((element) => {
            const text = (
                element.innerText ||
                element.value ||
                element.getAttribute('aria-label') ||
                ''
            ).trim();
            return (
                visible(element) &&
                !element.disabled &&
                element.getAttribute('aria-disabled') !== 'true' &&
                /^(start|run|submit|start workflow)$/i.test(text)
            );
        });
        if (candidates.length !== 1) {
            throw new Error(
                'Expected one Start/Run/Submit control; found ' +
                    candidates.length +
                    '.'
            );
        }
        candidates[0].click();
        return true;
    })()`);

const executeConfigurationStart = async (
    connection,
    definition,
    inputs
) =>
    connection.evaluate(`(async () => {
        const element = document.querySelector(
            '[ng-controller^="workflowConfigurationController"]'
        );
        const angularElement = angular.element(element);
        const service = angularElement
            .injector()
            .get('workflowConfigurationService');
        const startInfo = {
            DocumentUids: ${JSON.stringify(inputs.documents)},
            Params: htmlEncode(${JSON.stringify(inputs.params)}),
        };
        const result = await service.startWorkflow(
            ${JSON.stringify(definition.versionUid)},
            startInfo,
            ${JSON.stringify(definition.definitionUid)}
        );
        if (result?.success !== true) {
            throw new Error(
                result?.message ||
                'CLM did not accept the workflow start request.'
            );
        }
        return {
            success: true,
            responseKeys: Object.keys(result).sort(),
        };
    })()`);

const fetchInstances = async (connection) =>
    connection.evaluate(`(async () => {
        const request = performance
            .getEntriesByType('resource')
            .map((entry) => entry.name)
            .reverse()
            .find((url) => url.includes('/workflow/LoadInstances'));
        if (!request) return null;
        const response = await fetch(request, {
            credentials: 'same-origin',
            cache: 'no-store',
        });
        if (!response.ok) {
            throw new Error(
                'LoadInstances returned ' + response.status + '.'
            );
        }
        return response.json();
    })()`);

const shapeOf = (value, depth = 0) => {
    if (value === null) return 'null';
    if (typeof value === 'string') {
        try {
            return {
                serializedJson: shapeOf(JSON.parse(value), depth),
            };
        } catch {
            return 'string';
        }
    }
    if (Array.isArray(value)) {
        return {
            type: 'array',
            length: value.length,
            item:
                value.length > 0 && depth < 5
                    ? shapeOf(value[0], depth + 1)
                    : undefined,
        };
    }
    if (typeof value !== 'object') return typeof value;
    if (depth >= 5) return { type: 'object' };
    return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
            key,
            shapeOf(child, depth + 1),
        ])
    );
};

const workflowTarget = await getWorkflowTarget();
if (!workflowTarget) {
    throw new Error('Authenticated CLM workflow tab not found.');
}
const workflowConnection = await connect(workflowTarget);
const definitions = await listDefinitions(workflowConnection);

if (mode === 'list') {
    console.log(
        JSON.stringify(
            {
                format: 'dsdebug.clm-parity-runner.definitions',
                version: 1,
                definitions: definitions.filter(
                    isParityDefinition
                ),
            },
            null,
            2
        )
    );
    workflowConnection.socket.close();
} else if (mode === 'instances-shape') {
    const payload = await fetchInstances(workflowConnection);
    console.log(
        JSON.stringify(
            {
                format:
                    'dsdebug.clm-parity-runner.instances-shape',
                version: 1,
                shape: shapeOf(payload),
            },
            null,
            2
        )
    );
    workflowConnection.socket.close();
} else if (mode === 'instances') {
    const definition = assertParityDefinition(
        resolveParityDefinition(
            definitions,
            argument('--definition')
        )
    );
    const payload = await fetchInstances(workflowConnection);
    const instances = payload
        ? normalizeWorkflowInstances(payload).filter(
              (instance) =>
                  instance.definitionUid ===
                      definition.definitionUid ||
                  instance.name === definition.name
          )
        : [];
    console.log(
        JSON.stringify(
            {
                format: 'dsdebug.clm-parity-runner.instances',
                version: 1,
                definition: {
                    definitionUid: definition.definitionUid,
                    name: definition.name,
                },
                instances,
            },
            null,
            2
        )
    );
    workflowConnection.socket.close();
} else if (mode === 'inspect') {
    const definition = assertParityDefinition(
        resolveParityDefinition(
            definitions,
            argument('--definition')
        )
    );
    const surface = await openStartSurface(
        workflowConnection,
        definition
    );
    console.log(
        JSON.stringify(
            {
                format: 'dsdebug.clm-parity-runner.start-contract',
                version: 1,
                definition: {
                    definitionUid: definition.definitionUid,
                    name: definition.name,
                    published: definition.published,
                },
                startSurface: surface.source,
                start:
                    surface.source ===
                    'configuration-controller'
                        ? {
                              pathname: WORKFLOW_PATH,
                              queryKeys: [],
                              source: 'controller',
                              controls: [
                                  {
                                      name: 'documents',
                                      type: 'document-uids',
                                      required: false,
                                  },
                                  {
                                      name: 'params',
                                      type: 'string',
                                      required: false,
                                  },
                              ],
                          }
                        : await getStartFormContract(
                              surface.connection
                          ),
            },
            null,
            2
        )
    );
    if (surface.connection !== workflowConnection) {
        surface.connection.socket.close();
    }
    workflowConnection.socket.close();
} else if (mode === 'run') {
    const scenarioPath = argument('--scenario');
    if (!scenarioPath) {
        throw new Error('Run mode requires --scenario <file>.');
    }
    const scenario = JSON.parse(
        await readFile(scenarioPath, 'utf8')
    );
    const {
        definition,
        inputs,
        timeoutMs,
        expectedStatus,
    } =
        validateParityScenario(scenario, definitions);
    const surface = await openStartSurface(
        workflowConnection,
        definition
    );
    const directStart =
        surface.source === 'configuration-controller';
    const startContract = directStart
        ? {
              pathname: WORKFLOW_PATH,
              queryKeys: [],
              source: 'controller',
              controls: [
                  {
                      name: 'documents',
                      type: 'document-uids',
                      required: false,
                  },
                  {
                      name: 'params',
                      type: 'string',
                      required: false,
                  },
              ],
          }
        : await getStartFormContract(surface.connection);
    const appliedInputs = directStart
        ? Object.keys(inputs)
        : await setScenarioInputs(
              surface.connection,
              inputs
          );
    const runStartedAt = new Date().toISOString();
    if (directStart) {
        await executeConfigurationStart(
            surface.connection,
            definition,
            inputs
        );
    } else {
        await submitStartForm(surface.connection);
    }
    const startedAt = Date.now();
    let instance = null;
    while (Date.now() - startedAt < timeoutMs) {
        const payload = await fetchInstances(workflowConnection);
        const instances = payload
            ? normalizeWorkflowInstances(payload)
            : [];
        instance = instances.find(
            (candidate) =>
                candidate.definitionUid ===
                    definition.definitionUid ||
                candidate.name === definition.name
        );
        if (
            instance &&
            instance.started &&
            new Date(instance.started).getTime() <
                new Date(runStartedAt).getTime() - 5000
        ) {
            instance = null;
        }
        if (
            instance &&
            /^(completed|failed|cancelled|terminated|suspended)$/i.test(
                instance.status
            )
        ) {
            break;
        }
        await delay(500);
    }
    if (!instance) {
        throw new Error(
            'No workflow instance appeared before the runner timeout.'
        );
    }
    const passed =
        !expectedStatus ||
        instance.status.toLowerCase() ===
            expectedStatus.toLowerCase();
    console.log(
        JSON.stringify(
            {
                format: 'dsdebug.clm-parity-runner.result',
                version: 1,
                definition: {
                    definitionUid: definition.definitionUid,
                    name: definition.name,
                    versionUid: definition.versionUid,
                },
                startSurface: surface.source,
                startContract,
                appliedInputs,
                instance,
                expectation: expectedStatus
                    ? {
                          status: expectedStatus,
                          passed,
                      }
                    : null,
            },
            null,
            2
        )
    );
    if (surface.connection !== workflowConnection) {
        surface.connection.socket.close();
    }
    workflowConnection.socket.close();
    if (!passed) process.exitCode = 1;
} else {
    throw new Error(`Unknown runner mode: ${mode}`);
}
