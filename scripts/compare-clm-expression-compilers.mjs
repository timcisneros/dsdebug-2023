const DEBUG_URL =
    process.env.DSDEBUG_CHROME_DEBUG_URL || 'http://127.0.0.1:9223';
const LOCAL_COMPILER_URL =
    process.env.DSDEBUG_LOCAL_COMPILER_URL ||
    'http://127.0.0.1:5055/expression';
const TARGET_PATH = '/atlas/workflow/designer';

const cases = [
    ['string', 'return "hello";'],
    ['variable', 'return GetVariableValue("Params.Id");'],
    ['system', 'return GetVariableValue("System.guid");'],
    [
        'statements',
        'string value = GetVariableValue("Name");\nreturn value.Trim();',
    ],
    ['date', 'return DateTime.UtcNow.AddDays(1);'],
    ['convert', 'return Convert.ToInt32("42") + 1;'],
    [
        'unqualified-list',
        'var values = new List<string>();\nvalues.Add("x");\nreturn values.Count;',
    ],
    ['unqualified-linq', 'return Enumerable.Range(1, 3).Sum();'],
    [
        'string-builder',
        'var value = new StringBuilder();\nvalue.Append("x");\nreturn value.ToString();',
    ],
    [
        'regular-expression',
        'return System.Text.RegularExpressions.Regex.IsMatch("abc", "^a");',
    ],
    [
        'xml',
        'var document = new XmlDocument();\ndocument.LoadXml("<r />");\nreturn document.OuterXml;',
    ],
    [
        'json',
        'var value = JsonNode.Parse("{\\"ok\\":true}");\nreturn value["ok"].ToString();',
    ],
    ['unknown', 'return MissingClmFunction("Name");'],
    ['syntax', 'return GetVariableValue("Name") + ;'],
    ['restricted-io', 'return System.IO.File.ReadAllText("x");'],
    [
        'restricted-environment',
        'return System.Environment.GetEnvironmentVariable("PATH");',
    ],
];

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
    const response = await command('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
    });
    if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description);
    }
    return response.result.value;
};

const tenantResults = await evaluate(`(async () => {
    const cases = ${JSON.stringify(cases)};
    const service = angular
        .element(
            document.querySelector('#expressionContainer') ||
            document.querySelector('[ng-controller]') ||
            document.body
        )
        .injector()
        .get('workflowDataService');
    return Promise.all(cases.map(async ([name, code]) => {
        try {
            const result = await service.compileExpression({
                code,
                returnType: 'System.Object',
                additionalCode: '',
            });
            return [name, 200, result];
        } catch (error) {
            return [name, error?.status || 500, {
                success: false,
                error:
                    error?.data?.error ||
                    error?.statusText ||
                    String(error),
            }];
        }
    }));
})()`);

const localResults = await Promise.all(
    cases.map(async ([name, code]) => {
        const response = await fetch(LOCAL_COMPILER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code,
                returnType: 'System.Object',
                additionalCode: '',
            }),
        });
        const text = await response.text();
        let result;
        try {
            result = JSON.parse(text);
        } catch {
            result = { success: false, error: text.slice(0, 500) };
        }
        return [name, response.status, result];
    })
);

const byName = (results) =>
    new Map(results.map(([name, status, result]) => [
        name,
        { status, ...result },
    ]));
const tenantByName = byName(tenantResults);
const localByName = byName(localResults);
const comparison = cases.map(([name, code]) => {
    const tenant = tenantByName.get(name);
    const local = localByName.get(name);
    return {
        name,
        code,
        parity: tenant.success === local.success,
        tenant,
        local,
    };
});

console.log(
    JSON.stringify(
        {
            format: 'dsdebug.clm-expression-compiler-comparison',
            version: 1,
            comparedAt: new Date().toISOString(),
            comparison,
        },
        null,
        2
    )
);
socket.close();
