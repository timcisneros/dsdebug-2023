import { writeFile } from 'node:fs/promises';

const DEFAULT_DEBUG_URL = 'http://127.0.0.1:9223';
const DEFAULT_OUTPUT = 'clm-variable-types.capture.json';
const TARGET_PATH = '/atlas/workflow/designer';
const VARIABLE_TYPES = [
    'Actor',
    'CustomXml',
    'Date',
    'Document',
    'Folder',
    'IdList',
    'Iterator',
    'Number',
    'Text',
];

const args = process.argv.slice(2);
const argument = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : fallback;
};
const delay = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));

const debugUrl = argument('--debug-url', DEFAULT_DEBUG_URL);
const output = argument('--output', DEFAULT_OUTPUT);
const targetResponse = await fetch(`${debugUrl}/json/list`);
const targets = await targetResponse.json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        candidate.url.includes(TARGET_PATH) &&
        candidate.webSocketDebuggerUrl
);

if (!target) {
    throw new Error('No authenticated CLM designer tab was found.');
}

const socket = new WebSocket(target.webSocketDebuggerUrl);
let commandId = 0;
const pending = new Map();

const command = (method, params = {}) =>
    new Promise((resolve, reject) => {
        const id = ++commandId;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
    });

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

const evaluate = async (expression) => {
    const result = await command('Runtime.evaluate', {
        expression,
        returnByValue: true,
    });
    if (result.exceptionDetails) {
        throw new Error(
            result.exceptionDetails.exception?.description ||
                result.exceptionDetails.text
        );
    }
    return result.result.value;
};

await evaluate(`(() => {
    const variableTab = [...document.querySelectorAll('button')]
        .find((element) => element.textContent.trim() === 'Variables');
    variableTab?.click();
    const createButton = [...document.querySelectorAll('button')]
        .find((element) => element.textContent.trim() === 'Create a Variable');
    createButton?.click();
    return true;
})()`);
await delay(150);

const captures = {};
for (const type of VARIABLE_TYPES) {
    await evaluate(`(() => {
        const visibleOption = [...document.querySelectorAll('li[data-value]')]
            .some((element) => element.getBoundingClientRect().width > 0);
        if (visibleOption) return true;
        const combo = [...document.querySelectorAll('[role="combobox"]')]
            .find((element) =>
                element.textContent.toLowerCase().includes('variable type')
            );
        if (!combo) throw new Error('Variable type selector is unavailable.');
        combo.click();
        return true;
    })()`);
    await delay(75);
    await evaluate(`(() => {
        const option = [...document.querySelectorAll('li[data-value]')]
            .find((element) => element.dataset.value === ${JSON.stringify(type)});
        if (!option) throw new Error('Variable type option is unavailable.');
        option.click();
        return true;
    })()`);
    await delay(75);
    captures[type] = await evaluate(`(() => {
        const host = [...document.querySelectorAll('[ng-controller]')]
            .find((element) =>
                element.getAttribute('ng-controller') ===
                'workflowDesignerVariableController as variableCtrlr'
            );
        const variable = angular.element(host).scope()
            .variableCtrlr.model.currentVariable;
        return JSON.parse(JSON.stringify(variable));
    })()`);
}

await writeFile(
    output,
    `${JSON.stringify(
        {
            format: 'dsdebug.clm-variable-types',
            version: 1,
            variableTypes: captures,
        },
        null,
        2
    )}\n`,
    'utf8'
);

console.log(
    JSON.stringify(
        {
            output,
            types: Object.keys(captures),
        },
        null,
        2
    )
);
socket.close();
