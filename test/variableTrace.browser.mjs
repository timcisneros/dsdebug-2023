import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { withDesigner, downloadJson, openWorkflowFiles } from './browserHarness.mjs';
import { traceVariable } from '../src/utils/variableTrace.js';

const fixturePath = fileURLToPath(new URL('../data/data.json', import.meta.url));
const emptyPath = fileURLToPath(new URL('../data/New Workflow.json', import.meta.url));
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const selectVariable = async (panel, name) => {
    await panel.getByText('Analyzing references…', { exact: true }).waitFor({ state: 'hidden' });
    await panel.getByLabel('Find a variable').click();
    await panel.getByLabel('Find a variable').fill(name);
    await panel.locator(`.variable-trace-choice[data-value=${JSON.stringify(name)}]`).click();
};
const assertTraceHeadingVisible = async (page, name) => {
    // Visibility alone does not detect another element covering the heading.
    await page.waitForFunction((name) => {
        const heading = document.querySelector('[data-workflow-active="true"] .variable-trace-current');
        if (!heading || heading.textContent !== `Tracing ${name}`) return false;
        const bounds = heading.getBoundingClientRect();
        const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        return hit === heading || heading.contains(hit);
    }, name);
};
test('CLM path lookups, collection keys and literal percent tags retain separate traces and navigation', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(cell => cell.activityName === 'StartActivity').definedVariables.value.push(
            { type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' } },
            { type: 'String', value: { name: 'Discount%', displayType: 'Text' } },
        );
        const expressions = [
            ['Path getter', 'return GetVariableValue("Payload.Root.Value");'],
            ['Collection key', 'return _context.Variables["Payload.Root.Value"].Value;'],
            ['XML collection key', 'return _context.XmlVariables["Payload.Root.Value"].ValueString;'],
            ['System getter', 'return GetVariableValue("Date");'],
            ['Ordinary Date key', 'return _context.Variables["Date"].Value;'],
        ];
        for (const [i, [name, code]] of expressions.entries()) data.cells.push({
            id: `path-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: name },
            message: { type: 'Expression', value: { code, additionalCode: '' } },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
        });
        const text = 'prefix <%#Variable.Discount%%>';
        data.cells.push({
            id: 'percent-tag', type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: 'Percent merge tag' },
            message: { type: 'String', value: text }, icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 800 }, size: { width: 100, height: 70 },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'lookup-paths.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        for (const [name, titles] of [
            ['Payload', ['Path getter']], ['Payload.Root.Value', ['Collection key', 'XML collection key']],
            ['Date (System)', ['System getter']], ['Date', ['Ordinary Date key']],
        ]) {
            await selectVariable(panel, name);
            assert.deepEqual(await panel.locator('.variable-trace-step-title > span:first-child').allTextContents(), titles);
        }
        await selectVariable(panel, 'Payload.Root.Value');
        assert.equal(await panel.getByLabel('Variable path').count(), 0);
        const step = panel.locator('.variable-trace-step').first();
        await step.locator(':scope > details > summary').click();
        await step.locator('.variable-trace-field-link').click();
        const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
        await dialog.waitFor();
        assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), expressions[1][1]);
        await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === 7);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await selectVariable(panel, 'Discount%');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        await panel.locator('.variable-trace-notes > summary').click();
        assert.equal(await panel.locator('.variable-trace-notes li').count(), 1);
        await panel.locator('.variable-trace-notes .variable-trace-field-link').click();
        await page.waitForFunction(() => {
            const e = document.activeElement;
            return e?.closest('[data-field-path="data.message.value"]') && e.selectionStart === 7;
        });
        assert.equal(await page.locator(':focus').inputValue(), text);
        assert.doesNotMatch(await panel.textContent(), /pnpm|npm|edgesOut|stack trace|build failed/i);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
test('runtime name matching, encoded tags and Log literals preserve counts, navigation and retry', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(cell => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'String', value: { name: 'Résumé', displayType: 'Text' },
        });
        const encoded = 'prefix &eacute; &#X3C;&#37;&#35;variable.Re\u0301sume\u0301&#37;&#X3E;';
        const values = [
            ['Encoded tag', { type: 'String', value: encoded }],
            ['Qualified getter', { type: 'Expression', value: { code: 'return GetVariableValue("Variable.RÉSUMÉ");', additionalCode: '' } }],
            ['Literal imported value', { type: 'Variable', value: { type: 'String', value: 'Résumé' } }],
        ];
        values.forEach(([name, message], i) => data.cells.push({
            id: `names-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: name }, message,
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {}, position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
        }));
        let available = false;
        await page.route('**/api/trace/names', route => available ? route.continue() : route.fulfill({
            status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'pnpm build failed; dotnet ENOENT' }),
        }));
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'runtime-names.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await panel.getByRole('alert').waitFor();
        assert.match(await panel.getByRole('alert').textContent(), /Variable name matching is unavailable/);
        await selectVariable(panel, 'Résumé');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.doesNotMatch(await editor.innerText(), /pnpm|dotnet|ENOENT|build failed/);
        available = true;
        await panel.getByRole('button', { name: 'Retry analysis', exact: true }).click();
        await panel.getByText('Analyzing references…').waitFor({ state: 'hidden' });
        await panel.getByRole('status').filter({ hasText: '2 steps · 2 reads · 0 writes' }).waitFor();
        assert.deepEqual(await panel.locator('.variable-trace-step-title > span:first-child').allTextContents(), ['Encoded tag', 'Qualified getter']);
        const step = panel.locator('.variable-trace-step').first();
        await step.locator(':scope > details > summary').click();
        await step.locator('.variable-trace-field-link').click();
        await page.waitForFunction(offset => {
            const e = document.activeElement;
            return e?.closest('[data-field-path="data.message.value"]') && e.selectionStart === offset;
        }, encoded.indexOf('&#X3C;'));
        assert.equal(await page.locator(':focus').inputValue(), encoded);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
test('assignment text, imported targets and unresolved selections preserve trace navigation and secret previews', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const typed = (name, type = 'String') => ({ type: 'Variable', value: { type, value: name } });
        data.cells.find(cell => cell.activityName === 'StartActivity').definedVariables.value.push(
            ...['uid', 'Out', 'Secret'].map(name => ({ type: 'String', value: { name, displayType: 'Text', ...(name === 'Secret' ? { isSecret: true } : {}) } })),
            { type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' } },
        );
        data.cells.push({
            id: 'assignments', type: 'springcm.Step', activityName: 'UpdateVariableActivity',
            name: { type: 'String', value: 'Assignments' },
            variableUpdates: { type: 'VariableUpdate', value: [
                { variableToConfigure: typed('OUT'), variableValue: { type: 'String', value: 'Variable.UID' } },
                { variableToConfigure: typed('SECRET'), variableValue: { type: 'String', value: 'PRIVATE_CONFIG_MARKER' } },
                { variableToConfigure: typed('Out'), variableValue: { type: 'Variable', value: 'uid' } },
                { variableToConfigure: typed('PAYLOAD.Root.Value', 'Xml'), variableValue: { type: 'String', value: '<Value>marker</Value>' } },
            ] },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 }, size: { width: 100, height: 70 },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'assignment-navigation.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        const step = panel.locator('.variable-trace-step');
        const reveal = async (name, status) => {
            await selectVariable(panel, name);
            assert.equal(await panel.getByRole('status').textContent(), status);
            if (!await step.locator(':scope > details').evaluate(element => element.open))
                await step.locator(':scope > details > summary').click();
        };
        const navigate = async (link, path, expectedValue) => {
            await link.click();
            const dialog = page.getByRole('dialog', { name: 'Configure Variable Updates', exact: true });
            await dialog.waitFor();
            await page.waitForFunction(path => {
                const target = document.querySelector(`[data-trace-field="true"][data-field-path="${path}"]`);
                return target && target.contains(document.activeElement);
            }, path);
            assert.equal(await page.locator(':focus').inputValue(), expectedValue);
            if (expectedValue === 'Variable.UID')
                assert.equal(await page.locator(':focus').evaluate(element => element.selectionStart), 0);
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
            await dialog.waitFor({ state: 'hidden' });
        };
        await reveal('uid', '1 step · 1 read · 0 writes');
        assert.match(await step.textContent(), /Read · Configured text/);
        await navigate(step.locator('.variable-trace-field-link'), 'data.variableUpdates.value.0.variableValue', 'Variable.UID');
        await reveal('Out', '1 step · 0 reads · 2 writes');
        assert.match(await step.textContent(), /Value from Variable.UID/);
        assert.match(await step.textContent(), /Variable selection unresolved/);
        await navigate(step.locator('.variable-trace-field-link').first(), 'data.variableUpdates.value.0.variableToConfigure', 'OUT');
        await reveal('Secret', '1 step · 0 reads · 1 write');
        assert.match(await step.textContent(), /Hidden \(secret variable\)/);
        assert.doesNotMatch(await panel.textContent(), /PRIVATE_CONFIG_MARKER/);
        await reveal('Payload', '1 step · 0 reads · 1 write');
        assert.match(await step.textContent(), /PAYLOAD.Root.Value/);
        await navigate(step.locator('.variable-trace-field-link'), 'data.variableUpdates.value.3.variableToConfigure', 'PAYLOAD.Root.Value');
        await panel.locator('.variable-trace-notes > summary').click();
        const issue = panel.locator('.variable-trace-notes li').filter({ hasText: 'DSDebug does not recognize the variable selection format in this assignment.' });
        await navigate(issue.locator('.variable-trace-field-link'), 'data.variableUpdates.value.2.variableValue', 'uid');
        assert.doesNotMatch(await panel.textContent(), /pnpm|npm|edgesOut|stack trace|build failed/i);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
test('iterator source links, full selection keys and imported paths stay accurate and navigable', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const types = JSON.parse(await fs.readFile(new URL('./fixtures/clm-variable-types.json', import.meta.url), 'utf8'));
        const declaration = (type, name, extra = {}) => {
            const value = structuredClone(types.types[type].declaration);
            Object.assign(value.value, { name, displayName: name, ...extra });
            return value;
        };
        const start = data.cells.find(cell => cell.activityName === 'StartActivity');
        const outerIndex = start.definedVariables.value.length + 1;
        start.definedVariables.value.push(
            declaration('CustomXml', 'Payload'),
            declaration('Iterator', 'Outer', { path: 'PAYLOAD.Root.Row' }),
            declaration('Iterator', 'Inner', { path: 'OUTER.Row.Value' }),
            declaration('Iterator', 'Item', { path: 'Payload.Root.Row' }),
            declaration('Iterator', 'Item.WithDot', { path: 'Payload.Root.Row' }),
            declaration('Iterator', 'Direct', { path: 'Payload.Root.Row' }),
        );
        for (const [i, name] of ['OUTER', 'ITEM.WITHDOT', 'XmlVariables.DIRECT'].entries()) data.cells.push({
            id: `loop-${i}`, type: 'springcm.Step', activityName: 'XPathForEachLoopActivity',
            name: { type: 'String', value: `Loop ${i}` },
            xmlIterator: i === 2 ? { type: 'String', value: name } : { type: 'Variable', value: { type: 'Iterator', value: name } },
            execution: { type: 'String', value: 'serial' },
            icon: { path: 'for_each_loop.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'iterator-navigation.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'Inner');
        await panel.getByRole('button', { name: 'Trace source Outer', exact: true }).click();
        assert.equal(await panel.getByLabel('Find a variable').inputValue(), 'Outer');
        assert.equal(await panel.getByRole('status').textContent(), '2 steps · 0 reads · 0 writes · 2 unknown');
        await panel.getByRole('button', { name: 'Trace source Payload', exact: true }).click();
        assert.equal(await panel.getByLabel('Find a variable').inputValue(), 'Payload');
        const startStep = panel.locator('.variable-trace-step');
        await startStep.locator(':scope > details > summary').click();
        await startStep.locator('li').filter({ hasText: 'Iterator: Outer' }).locator('.variable-trace-field-link').click();
        await page.waitForFunction(path => document.activeElement?.closest(`[data-field-path="${path}"][data-trace-field]`),
            `data.definedVariables.value.${outerIndex}.value.path`);
        assert.equal(await page.locator(':focus').inputValue(), 'PAYLOAD.Root.Row');
        assert.equal(await page.locator(':focus').evaluate(element => element.readOnly), true);
        await panel.getByRole('button', { name: 'Trace iterator Outer', exact: true }).click();
        const loop = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: 'Loop 0 Unknown', exact: true }) });
        await loop.locator(':scope > details > summary').click();
        await loop.locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.xmlIterator.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'OUTER');
        assert.equal(await page.locator(':focus').locator('option:checked').textContent(), 'OUTER');
        await selectVariable(panel, 'Item.WithDot');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 0 writes · 1 unknown');
        assert.equal(await panel.getByLabel('Variable path').count(), 0);
        await selectVariable(panel, 'Direct');
        const direct = panel.locator('.variable-trace-step');
        await direct.locator(':scope > details > summary').click();
        await direct.locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.xmlIterator.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'XmlVariables.DIRECT');
        await selectVariable(panel, 'Item');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.equal(await panel.locator('.variable-trace-notes').count(), 0);
        await editor.getByRole('tab', { name: 'Variables', exact: true }).click();
        await editor.getByLabel('Options for Outer', { exact: true }).click();
        await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
        const source = editor.getByText('Source schema path', { exact: true }).locator('..').locator('select');
        assert.equal(await source.inputValue(), 'PAYLOAD.Root.Row');
        await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
test('CLM expressions without final semicolons retain references and navigate to the unchanged source', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-expression-terminators.json', import.meta.url), 'utf8'));
        const cases = fixture.cases.filter(sample => sample.clmAccepted);
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(cell => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'String', value: { name: 'TerminatorVariable', displayType: 'Text' },
        });
        for (const [i, sample] of cases.entries()) data.cells.push({
            id: `terminator-${i}`, type: 'springcm.Step', activityName: 'LogActivity',
            name: { type: 'String', value: sample.name },
            message: { type: 'Expression', value: { code: sample.code.replaceAll('"A"', '"TerminatorVariable"'), additionalCode: sample.additionalCode } },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'expression-terminators.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'TerminatorVariable');
        assert.equal(await panel.getByRole('status').textContent(), '9 steps · 9 reads · 0 writes');
        assert.equal(await panel.locator('.variable-trace-notes').count(), 0);
        const step = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: 'missing final semicolon Read', exact: true }) });
        await step.locator('summary').click();
        await step.locator('.variable-trace-field-link').click();
        const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
        await dialog.waitFor();
        assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), 'return GetVariableValue("TerminatorVariable")');
        await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === 7);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.deepEqual(await downloadJson(page), data);
    });
});
test('CLM conditional fields determine trace results and navigate without changing the workflow', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-field-visibility.json', import.meta.url), 'utf8'));
        const cases = fixture.cases.filter(sample => sample.activityName !== 'StartActivity');
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(cell => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'String', value: { name: 'A', displayType: 'Text' },
        });
        for (const [i, sample] of cases.entries()) data.cells.push({
            id: `conditional-${i}`, type: 'springcm.Step', activityName: sample.activityName,
            name: { type: 'String', value: sample.name }, ...sample.fields,
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'conditional-fields.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'A');
        assert.equal(await panel.getByRole('status').textContent(), '4 steps · 5 reads · 0 writes');
        assert.deepEqual(await panel.locator('.variable-trace-step-title > span:first-child').allTextContents(), [
            'legacy sender refers to itself', 'envelope selector', 'active transformation cascade', 'App Center HTTP connection',
        ]);
        for (const [name, property] of [['legacy sender refers to itself', 'fromLegacy'], ['App Center HTTP connection', 'connectionName']]) {
            const step = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${name} Read`, exact: true }) });
            await step.locator(':scope > details > summary').click();
            await step.locator('.variable-trace-field-link').click();
            await page.waitForFunction(property => document.activeElement?.closest(`[data-field-path="data.${property}.value"]`), property);
            if (property === 'connectionName') {
                assert.equal(await page.locator(':focus').getAttribute('readonly'), '');
                assert.deepEqual(JSON.parse(await page.locator(':focus').inputValue()), { type: 'String', value: 'A' });
                assert.equal(await page.getByRole('dialog', { name: 'Expression Builder', exact: true }).count(), 0);
                await page.getByRole('button', { name: 'Open Connection expression builder', exact: true }).click();
                const expression = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
                await expression.waitFor();
                assert.equal(await expression.getByLabel('Connection C# expression', { exact: true }).inputValue(), '');
                await expression.getByRole('button', { name: 'Cancel', exact: true }).click();
            }
            assert.equal(await page.locator('[data-field-path="data.addConnectionLink.value"]').count(), 0);
            assert.equal(await page.locator('[data-field-path="data.manageConnectionsLink.value"]').count(), 0);
        }
        assert.doesNotMatch(await panel.textContent(), /pnpm|npm|edgesOut|stack trace|build failed/i);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
test('deferred execution keeps mutation locations navigable without notes from cleared or completed effects', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/expression-deferred-execution.json', import.meta.url), 'utf8'));
        fixture.cases.push(...JSON.parse(await fs.readFile(new URL('./fixtures/expression-iterator-consumers.json', import.meta.url), 'utf8')).cases);
        fixture.cases.push(...JSON.parse(await fs.readFile(new URL('./fixtures/expression-iterator-projections.json', import.meta.url), 'utf8')).cases);
        const names = new Set(['discarded reset sequence', 'reset enumerator advanced', 'unconsumed store sequence',
            'cleared callback list', 'advances through source helper twice', 'foreach iterator body reset', 'linq deferred where consumed',
            'take reset first', 'first disposes', 'opaque consumer enumerates',
            'select transformed first value breaks first', 'select transformed second value breaks second',
            'byte iteration conversion breaks second', 'select reference fresh', 'reused selector item==3',
            'mixed signed unsigned promotion second', 'completed selector ToList then source clears',
            'stored completed selector foreach then source clears']);
        const cases = fixture.cases.filter(sample => names.has(sample.name));
        assert.equal(cases.length, names.size);
        assert.ok(cases.every(sample => sample.clmAccepted));
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(cell => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' },
        });
        for (const [i, sample] of cases.entries()) data.cells.push({
            id: `deferred-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: sample.name },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
            message: { type: 'Expression', value: { code: sample.code, additionalCode: sample.additionalCode } },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'deferred-execution.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'Payload');
        assert.ok((await panel.getByRole('status').textContent()).startsWith(`${cases.length} steps · ${cases.length} reads · 0 writes`));
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        for (const sample of cases) {
            const offset = sample.code.indexOf('value.InnerText');
            const note = notes.locator('li').filter({ has: page.getByRole('button', { name: sample.name, exact: true }) });
            const location = note.getByRole('button', { name: `Message › Expression · Line 1, column ${offset + 1}`, exact: true });
            assert.equal(await location.count(), sample.standalonePayloadChanged ? 1 : 0, sample.name);
            if (!sample.standalonePayloadChanged) continue;
            await location.click();
            const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
            await dialog.waitFor();
            assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), sample.code);
            await page.waitForFunction(at => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === at, offset);
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        assert.doesNotMatch(await panel.textContent(), /pnpm|npm|edgesOut|stack trace|build failed/i);
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
    });
});
test('tracer filters, navigates, refreshes after undo, and preserves workflow data', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, errors, url }) => {
        const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
        const expected = traceVariable(buildVariableTraceIndex(fixture), 'VendorEmail');

        await page.goto(url, { waitUntil: 'networkidle' });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        const editor = page.locator('[data-workflow-active="true"]');
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await panel.getByLabel('Find a variable').waitFor();
        await selectVariable(panel, 'Comments');
        await panel.getByText('No references detected.', { exact: true }).waitFor();
        assert.equal(await panel.getByLabel('Reference type').count(), 0);
        assert.equal(await panel.getByRole('button', { name: 'Fit trace', exact: true }).count(), 0);
        assert.equal(await panel.locator('.variable-trace-notes').count(), 0, 'The empty workflow should not imply analysis issues.');
        await openWorkflowFiles(page, fixturePath);
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'VendorEmail');
        await page.getByLabel('Active variable trace').waitFor();
        assert.equal(await panel.locator('.variable-trace-notes').count(), 0, 'Empty output selections should not generate notes.');
        assert.equal(await panel.getByRole('button', { name: 'Export trace', exact: true }).count(), 0);
        assert.equal(await panel.getByLabel('Find a variable').inputValue(), 'VendorEmail');
        assert.equal(await panel.getByRole('heading', { name: 'Tracing VendorEmail', exact: true }).count(), 0, 'The closed selector should identify the variable without a duplicate heading.');
        assert.equal(await panel.getByRole('listbox', { name: 'Variables to trace' }).count(), 0, 'The selector should collapse after selection.');
        assert.equal(await panel.getByLabel('Variable path').count(), 0, 'Scalar variables should not have an empty path filter.');
        const firstReference = await panel.locator('.variable-trace-step').first().boundingBox();
        assert.ok(firstReference.y + firstReference.height < 600, 'References are buried beneath controls.');
        assert.equal(await panel.locator('.variable-trace-step').count(), expected.summary.steps);
        assert.equal(await panel.getByRole('status').textContent(), `${expected.summary.steps} steps · ${expected.summary.reads} reads · ${expected.summary.writes} writes`);
        await panel.getByRole('button', { name: 'Fit trace', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.react-flow__node.variable-trace-read'));
        assert.ok(await page.locator('.react-flow__node.variable-trace-write').count() > 0);

        await panel.getByLabel('Reference type').selectOption('read');
        assert.equal(await panel.locator('.variable-trace-step').count(), traceVariable(buildVariableTraceIndex(fixture), 'VendorEmail', { access: 'read' }).steps.length);
        assert.match(await panel.getByRole('status').textContent(), /0 writes$/);

        const search = panel.getByLabel('Find a variable');
        const filteredSteps = await panel.locator('.variable-trace-step-title').allTextContents();
        const canvasTrace = () => editor.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => [node.dataset.id, node.className]));
        const filteredCanvas = await canvasTrace();
        await search.click();
        await search.fill('NoSuchVariable');
        await assertTraceHeadingVisible(page, 'VendorEmail');
        await panel.getByText('No variables match these filters.', { exact: true }).waitFor();
        assert.deepEqual(await panel.locator('.variable-trace-step-title').allTextContents(), filteredSteps, 'Searching hid the active trace.');
        assert.deepEqual(await canvasTrace(), filteredCanvas, 'Searching changed canvas highlighting.');
        await search.press('Escape');
        assert.equal(await search.inputValue(), 'VendorEmail');
        assert.equal(await panel.getByRole('heading', { name: 'Tracing VendorEmail', exact: true }).count(), 0);
        assert.equal(await panel.getByLabel('Reference type').inputValue(), 'read');
        await selectVariable(panel, 'VendorEmail');
        assert.equal(await panel.getByLabel('Reference type').inputValue(), 'read', 'Reselecting a variable reset its filters.');
        await search.click();
        await search.fill('VendorName');
        await editor.getByLabel('Active variable trace').locator('span').click();
        assert.equal(await search.inputValue(), 'VendorEmail', 'Clicking away committed a search.');
        assert.equal(await panel.getByLabel('Reference type').inputValue(), 'read');

        await panel.getByLabel('Reference type').selectOption('all');
        await panel.locator('.variable-trace-step > details > summary').first().click();
        const firstLocation = panel.locator('.variable-trace-location').first();
        assert.equal(await firstLocation.getByRole('button', { name: 'Variable Updates [3] › Variable', exact: true }).count(), 1);
        assert.equal(await firstLocation.locator('details, textarea').count(), 0);
        await panel.locator('.variable-trace-step > details > summary').first().focus();
        await page.keyboard.press('Tab');
        assert.equal(await firstLocation.getByRole('button').evaluate((element) => element === document.activeElement), true);
        await page.keyboard.press('Enter');
        const settings = page.getByRole('dialog', { name: 'Configure Variable Updates', exact: true });
        await settings.waitFor();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.variableUpdates.value.2.variableToConfigure"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'VendorEmail');
        await settings.getByRole('button', { name: 'Cancel', exact: true }).click();
        await settings.waitFor({ state: 'hidden' });
        const emailStep = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: 'Email 1 Read', exact: true }) });
        await emailStep.locator(':scope > details > summary').click();
        assert.equal(await emailStep.locator('.variable-trace-field-link').textContent(), 'To [1]');
        await page.screenshot({ path: '/tmp/dsdebug-trace-field-labels.png' });
        await panel.locator('.variable-trace-step-title').last().click();
        await page.waitForFunction(() => document.querySelectorAll('.react-flow__node.selected').length === 1);
        // Allow any settings effects to run: inspecting must never persist defaults.
        await delay(400);
        const workflow = await downloadJson(page, page.getByLabel('Download JSON File', { exact: true }));
        assert.equal(digest(workflow), digest(fixture), 'Trace inspection changed the exported workflow.');
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true, 'Inspection created an undo entry.');

        await page.getByRole('tab', { name: 'Steps', exact: true }).click();
        await page.getByLabel('Active variable trace').getByRole('button', { name: 'Clear trace' }).click();
        assert.equal(await page.getByLabel('Active variable trace').count(), 0);
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        await page.waitForFunction(() => !document.querySelector(
            '.react-flow__node.variable-trace-read, .react-flow__node.variable-trace-write, .react-flow__node.variable-trace-readwrite, .react-flow__node.variable-trace-unknown, .react-flow__node.variable-trace-has-unknown, .react-flow__node.variable-trace-muted, .react-flow__node.variable-trace-context'
        ));

        const input = editor.getByPlaceholder("type 'help' for commands");
        await input.fill('variable trace VendorEmail');
        await input.press('Enter');
        await page.waitForFunction(() => [...document.querySelectorAll('.console')].some((element) => element.textContent.includes('VendorEmail')));
        await selectVariable(panel, 'VendorEmail');
        await input.fill(`node delete ${expected.steps[0].id}`);
        await input.press('Enter');
        await page.waitForFunction((count) => document.querySelectorAll('.variable-trace-step').length === count, expected.steps.length - 1);
        await input.fill('undo');
        await input.press('Enter');
        await page.waitForFunction((count) => document.querySelectorAll('.variable-trace-step').length === count, expected.steps.length);

        for (const name of ['VendorName', 'Body']) {
            await selectVariable(panel, name);
            const merged = traceVariable(buildVariableTraceIndex(fixture), name);
            const mergeStep = merged.steps.findIndex((step) => step.references.some((ref) => ref.source === 'template'));
            assert.ok(mergeStep >= 0);
            await panel.locator('.variable-trace-step > details > summary').nth(mergeStep).click();
            assert.equal(await panel.getByText('Read · Merge tag', { exact: true }).count(), 2);
        }
        await selectVariable(panel, 'ConfigEForm');
        await panel.getByLabel('Variable path').selectOption('ConfigEForm.Documents.Document.CustomFormFields.Subject');
        await panel.getByLabel('Reference type').selectOption('write');
        await search.click();
        await search.fill('Vendor');
        await search.press('Escape');
        await selectVariable(panel, 'ConfigEForm');
        assert.equal(await panel.getByLabel('Variable path').inputValue(), 'ConfigEForm.Documents.Document.CustomFormFields.Subject');
        assert.equal(await panel.getByLabel('Reference type').inputValue(), 'write');
        await panel.getByLabel('Reference type').selectOption('all');
        for (const summary of await panel.locator('.variable-trace-step > details > summary').all()) await summary.click();
        await panel.getByText('Whole variable', { exact: true }).first().waitFor();
        await panel.locator('.variable-trace-step li')
            .filter({ has: page.getByText('Whole variable', { exact: true }) })
            .filter({ hasText: 'Write ·' }).first().waitFor();
        await search.click();
        await search.fill('VendorEmail');
        await search.press('ArrowDown');
        await search.press('Enter');
        assert.equal(await search.inputValue(), 'VendorEmail');
        assert.equal(await panel.getByLabel('Reference type').inputValue(), 'all');
        await selectVariable(panel, 'ConfigEForm');
        assert.equal(await panel.getByLabel('Variable path').inputValue(), '', 'A different variable should start with its entire path.');
        await page.setViewportSize({ width: 640, height: 600 });
        await search.focus();
        await search.press('ArrowDown');
        await search.press('End');
        const options = panel.getByRole('listbox', { name: 'Variables to trace' });
        await page.waitForFunction(() => {
            const list = document.querySelector('[data-workflow-active="true"] .variable-trace-picker');
            const option = list?.querySelector('[data-highlighted]');
            if (!option) return false;
            const bounds = list.getBoundingClientRect(), item = option.getBoundingClientRect();
            return item.top >= bounds.top && item.bottom <= bounds.bottom + 1;
        });
        const popup = await panel.getByRole('dialog', { name: 'Choose variable' }).boundingBox();
        assert.ok(popup.x >= 0 && popup.x + popup.width <= 640 && popup.y + popup.height <= 600, 'The variable selector overflowed the viewport.');
        assert.equal(await options.locator('[data-highlighted] [data-part="item-text"]').textContent(), buildVariableTraceIndex(fixture).variables.at(-1).name);
        await assertTraceHeadingVisible(page, 'ConfigEForm');
        await page.screenshot({ path: '/tmp/dsdebug-trace-compact.png' });
        await search.press('Escape');
        await page.setViewportSize({ width: 1440, height: 1000 });

        const caretFixture = structuredClone(fixture);
        caretFixture.cells.find((cell) => cell.activityName === 'SendForExternalReviewNewActivity').notes = {
            type: 'String', value: '&lt;%#^ApproveComments%&gt; <%#Variable.MissingVariable%> <%#System.Date%>',
        };
        await openWorkflowFiles(page, {
            name: 'caret-workflow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(caretFixture)),
        });
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, '^ApproveComments');
        assert.equal(await panel.locator('.variable-trace-results > .variable-trace-type').textContent(), 'Runtime', 'CLM caret values were classified as undeclared variables.');
        await search.click();
        const caretIndex = buildVariableTraceIndex(caretFixture);
        const optionNames = () => panel.locator('[data-part="item-text"]').allTextContents();
        for (const [usage, matches] of [
            ['used', (variable) => variable.summary.references > 0],
            ['unused', (variable) => variable.summary.references === 0],
            ['undeclared', (variable) => !variable.declared && !['System', 'Runtime'].includes(variable.type)],
        ]) {
            await panel.getByLabel('Show variables').selectOption(usage);
            assert.deepEqual(await optionNames(), caretIndex.variables.filter(matches).map((variable) => variable.name));
            await panel.getByRole('heading', { name: 'Tracing ^ApproveComments', exact: true }).waitFor();
        }
        assert.ok((await optionNames()).includes('MissingVariable'));
        await panel.getByLabel('Show variables').selectOption('all');
        // Native filter focus must not close the popup; Escape also cancels from there.
        await panel.getByLabel('Show variables').focus();
        await page.keyboard.press('Escape');
        await panel.getByRole('dialog', { name: 'Choose variable' }).waitFor({ state: 'hidden' });
        assert.equal(await search.inputValue(), '^ApproveComments');

        const typeContracts = JSON.parse(await fs.readFile(new URL('./fixtures/clm-variable-types.json', import.meta.url), 'utf8'));
        // Exercise read-only, editable, and legacy declarations without this metadata.
        typeContracts.types.Document.declaration.value.editableValue = false;
        delete typeContracts.types.Text.declaration.value.editableValue;
        const typesFixture = structuredClone(fixture);
        typesFixture.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push(
            ...Object.values(typeContracts.types).map((type) => type.declaration), typeContracts.incoming,
        );
        typesFixture.cells.find((cell) => cell.activityName === 'SendForExternalReviewNewActivity').notes = {
            type: 'String', value: Object.values(typeContracts.types).map((type) => type.references[0].template).join('\n'),
        };
        await openWorkflowFiles(page, {
            name: 'all-types-workflow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(typesFixture)),
        });
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        for (const [type, contract] of Object.entries(typeContracts.types)) {
            await selectVariable(panel, contract.declaration.value.name);
            const metadata = await panel.locator('.variable-trace-results > .variable-trace-type').textContent();
            assert.equal(metadata.split(' · ')[0], type);
            assert.match(await panel.getByRole('status').textContent(), /\b[1-9]\d* reads?\b/, `No visible trace for ${type}`);
            assert.equal(metadata.includes('Value editing disabled'),
                contract.declaration.value.editableValue === false, `Incorrect editability for ${type}`);
        }
        await selectVariable(panel, typeContracts.types.Actor.declaration.value.name);
        await panel.getByLabel('Reference type').selectOption('write');
        await panel.getByText('No references match these filters.', { exact: true }).waitFor();
        await panel.getByLabel('Reference type').selectOption('all');
        assert.ok(await panel.locator('.variable-trace-step').count() > 0, 'An empty filter result prevented restoring the trace.');
        await selectVariable(panel, 'ExampleIterator');
        await panel.getByRole('button', { name: 'Trace source ExampleDocument', exact: true }).click();
        assert.equal(await search.inputValue(), 'ExampleDocument');
        await panel.locator('.variable-trace-step > details > summary').filter({ hasText: '1 reference' }).first().click();
        await panel.getByText('Unknown · Iterator source binding', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Trace iterator ExampleIterator', exact: true }).click();
        assert.equal(await search.inputValue(), 'ExampleIterator');
        await selectVariable(panel, 'RenamedIncoming');
        assert.match(await panel.locator('.variable-trace-results > .variable-trace-type').textContent(), /Incoming content/,
            'Renaming an incoming-content variable hid its CLM role.');
        const typesExport = await downloadJson(page, page.getByLabel('Download JSON File', { exact: true }));
        assert.equal(digest(typesExport), digest(typesFixture), 'Tracing all CLM types changed the imported workflow.');

        await openWorkflowFiles(page, emptyPath);
        await editor.getByLabel('Active variable trace').waitFor({ state: 'detached' });
        assert.deepEqual(errors, []);
    });
});

test('unknown access stays visible and separate from reads and writes in the panel and canvas', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
        const baseline = buildVariableTraceIndex(fixture);
        const unknownStep = fixture.cells.find((cell) => cell.activityName === 'StartActivity');
        const mixedStep = fixture.cells.find((cell) => cell.activityName === 'UpdateVariableActivity');
        for (const cell of [unknownStep, mixedStep]) {
            cell.futureOutput = { type: 'Variable', value: { type: 'String', value: 'VendorEmail' } };
        }
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'unknown-access.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'VendorEmail');
        assert.match(await panel.getByRole('status').textContent(), / · 2 unknown$/);
        await panel.getByRole('button', { name: `${unknownStep.name.value} Unknown`, exact: true }).waitFor();
        const mixed = panel.locator('.variable-trace-step').filter({ hasText: mixedStep.name.value });
        assert.match(await mixed.locator('.variable-trace-access').textContent(), /Write \+ unknown/i);
        await page.waitForFunction((ids) => ids.every((id) => {
            const node = document.querySelector(`[data-workflow-active="true"] .react-flow__node[data-id="${id}"]`);
            return node?.classList.contains('variable-trace-has-unknown') && getComputedStyle(node, '::after').borderStyle === 'dashed';
        }), [unknownStep.id, mixedStep.id]);

        await panel.getByLabel('Reference type').selectOption('unknown');
        assert.equal(await panel.getByRole('status').textContent(), '2 steps · 0 reads · 0 writes · 2 unknown');
        assert.deepEqual(await panel.locator('.variable-trace-access').allTextContents(), ['Unknown', 'Unknown']);
        for (const summary of await panel.locator('.variable-trace-step > details > summary').all()) await summary.click();
        assert.equal(await panel.getByText('Unknown · Configured field', { exact: true }).count(), 2);
        assert.equal(await panel.getByText('Read/write access is unresolved.', { exact: true }).count(), 2);
        assert.equal(await panel.locator('.variable-trace-field-link').filter({ hasText: 'Future Output' }).count(), 2);
        assert.equal(await panel.locator('.variable-trace-step code').count(), 0, 'Unknown access received an assignment preview.');

        for (const access of ['read', 'write']) {
            await panel.getByLabel('Reference type').selectOption(access);
            const expected = traceVariable(baseline, 'VendorEmail', { access });
            assert.equal(await panel.locator('.variable-trace-step').count(), expected.steps.length);
            assert.equal(await panel.getByRole('status').textContent(), `${expected.summary.steps} steps · ${expected.summary.reads} reads · ${expected.summary.writes} writes`);
            assert.equal(await panel.locator('.variable-trace-access').filter({ hasText: /unknown/i }).count(), 0);
            await page.waitForFunction(() => !document.querySelector('[data-workflow-active="true"] .variable-trace-has-unknown'));
        }
        await panel.getByLabel('Reference type').selectOption('all');
        assert.match(await panel.getByRole('status').textContent(), / · 2 unknown$/);
        await page.screenshot({ path: '/tmp/dsdebug-trace-unknown-access.png' });
        assert.equal(digest(await downloadJson(page)), digest(fixture));
        await editor.getByLabel('Active variable trace').getByRole('button', { name: 'Clear trace' }).click();
        await page.waitForFunction(() => !document.querySelector('[data-workflow-active="true"] .variable-trace-has-unknown'));
    });
});

test('analysis notes show concrete scoped issues and parent context stays beside its reference', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
        const start = fixture.cells.find((cell) => cell.activityName === 'StartActivity');
        start.definedVariables.value.push(structuredClone(start.definedVariables.value.find((variable) => variable.value.name === 'VendorName')));
        const email = fixture.cells.find((cell) => cell.activityName === 'SendEmailActivity');
        email.subject = { type: 'Expression', value: { code: 'return $"For {GetVariableValue("VendorEmail")}";' } };
        const parent = structuredClone(fixture.cells.find((cell) => cell.activityName === 'UpdateVariableActivity'));
        Object.assign(parent, { id: 'trace-parent-assignment', activityName: 'UpdateParentVariableActivity', name: { type: 'String', value: 'Update parent' } });
        parent.variableUpdates = { type: 'VariableUpdate', value: [{
            variableToConfigure: { type: 'Definition', value: { name: 'Parent workflow', variable: { type: 'String', value: 'ParentEmail' } } },
            variableValue: { type: 'Variable', value: { type: 'String', value: 'VendorEmail' } },
        }] };
        fixture.cells.push(parent);
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'scoped-notes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
        const editor = page.locator('[data-workflow-active="true"]');
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'VendorEmail');
        assert.equal(await panel.locator('.variable-trace-notes').count(), 0, 'An unrelated declaration or normal parent assignment generated a note.');
        const parentStep = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: 'Update parent Read', exact: true }) });
        await parentStep.locator('summary').click();
        await parentStep.getByText('Parent target: ParentEmail (Parent workflow)', { exact: true }).waitFor();
        const emailStep = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: 'Email 1 Read', exact: true }) });
        await emailStep.locator('summary').click();
        assert.equal(await emailStep.getByText('Read · Expression', { exact: true }).count(), 1, 'Removing interpolation warnings lost a real lookup.');

        await selectVariable(panel, 'VendorName');
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        await notes.getByText("Variable 'VendorName' is declared more than once.", { exact: true }).waitFor();
        assert.equal(await notes.locator('li').count(), 1);
        assert.equal(await notes.locator('.variable-trace-field-link').count(), 1);
        await selectVariable(panel, 'VendorEmail');
        assert.equal(await notes.count(), 0);

        email.subject.value.code = 'return $"For {GetVariableValue(variableName)}";';
        await openWorkflowFiles(page, { name: 'unresolved-lookup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'VendorEmail');
        await notes.locator('summary').click();
        await notes.getByText('The variable lookup call could not be resolved.', { exact: true }).waitFor();
        assert.equal(await notes.locator('li').count(), 1, 'An unresolved target must remain visible without unrelated declaration notes.');
        assert.match(await notes.locator('.variable-trace-field-link').textContent(), /Subject.*Line 1, column 15/);
        await page.screenshot({ path: '/tmp/dsdebug-trace-scoped-notes.png' });
        await selectVariable(panel, 'VendorName');
        assert.equal(await notes.locator('li').count(), 2);
        assert.deepEqual(await downloadJson(page), fixture, 'Inspecting notes changed the workflow.');
    });
});

test('trace field links navigate by touch and search keeps the active variable visible', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, errors, url }) => {
        const touch = await page.context().browser().newPage({ hasTouch: true, viewport: { width: 640, height: 800 } });
        touch.on('pageerror', (error) => errors.push(error.message));
        await touch.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(touch, fixturePath);
        const panel = touch.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await touch.getByRole('tab', { name: 'Trace', exact: true }).tap();
        const search = panel.getByLabel('Find a variable');
        await search.tap();
        await search.fill('VendorEmail');
        await panel.locator('.variable-trace-choice').tap();
        await panel.locator('.variable-trace-step > details > summary').first().tap();
        const location = panel.locator('.variable-trace-location').first();
        await location.getByRole('button', { name: 'Variable Updates [3] › Variable', exact: true }).tap();
        const settings = touch.getByRole('dialog', { name: 'Configure Variable Updates', exact: true });
        await settings.waitFor();
        await touch.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.variableUpdates.value.2.variableToConfigure"]'));
        assert.equal(await touch.locator(':focus').inputValue(), 'VendorEmail');
        await settings.getByRole('button', { name: 'Cancel', exact: true }).tap();
        await settings.waitFor({ state: 'hidden' });
        await search.tap();
        await search.fill('VendorName');
        await assertTraceHeadingVisible(touch, 'VendorEmail');
        await touch.getByRole('tab', { name: 'Trace', exact: true }).tap();
        assert.equal(await search.inputValue(), 'VendorEmail');
        await touch.close();
    });
});

test('delegate reads, nested metadata and invalid calls stay distinct in the tracer', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'String', value: { name: 'AuditA', displayType: 'Text' },
        });
        const expression = (code) => ({ type: 'Expression', value: { code } });
        for (const [i, [name, message]] of [
            ['Delegate lookup', expression('Func<string,string> f = _context.GetVariableValue; var g = f; return g.Invoke("AuditA");')],
            ['Stored metadata', { type: 'String', value: 'Literal', extra: { value: { type: 'Variable', value: { type: 'String', value: 'AuditA' } } } }],
            ['Invalid lookup', expression('return GetVariableValue(wrongName: "AuditA");')],
            ['Expression metadata', { type: 'String', value: 'Literal', extra: expression('_context.Variables["AuditA"].Value = "x"; return GetVariableValue("AuditA");') }],
            ['Invalid indexer', expression('return _context.Variables["AuditA", "B"].Value;')],
        ].entries()) data.cells.push({
            id: `audit-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: name },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 }, message,
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'audit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'AuditA');
        assert.equal(await panel.getByRole('status').textContent(), '3 steps · 1 read · 0 writes · 3 unknown');
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        assert.equal(await notes.locator('li').count(), 2);
        await notes.getByText('The variable lookup call could not be resolved.', { exact: true }).waitFor();
        const indexerNote = notes.locator('li').filter({ hasText: 'The variable indexer could not be resolved.' });
        assert.match(await indexerNote.locator('.variable-trace-field-link').textContent(), /Message.*Line 1, column 8/);
        await indexerNote.locator('.variable-trace-field-link').click();
        const expressionEditor = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
        await expressionEditor.waitFor();
        assert.equal(await expressionEditor.getByLabel('Message C# expression', { exact: true }).inputValue(), 'return _context.Variables["AuditA", "B"].Value;');
        await expressionEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
        await panel.getByLabel('Reference type').selectOption('read');
        assert.equal(await panel.locator('.variable-trace-step').count(), 1);
        assert.equal(await panel.locator('.variable-trace-step-title > span').first().textContent(), 'Delegate lookup');
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        await panel.getByLabel('Reference type').selectOption('unknown');
        assert.equal(await panel.locator('.variable-trace-step').count(), 2);
        assert.equal(await panel.locator('.variable-trace-step-title > span').first().textContent(), 'Stored metadata');
        const metadata = panel.locator('.variable-trace-step').filter({ hasText: 'Expression metadata' });
        await metadata.locator('summary').click();
        assert.equal(await metadata.locator('.variable-trace-location').count(), 2);
        assert.doesNotMatch(await metadata.innerText(), /Assigned within expression|Read ·|Write ·/);
        assert.deepEqual(await downloadJson(page), data);
    });
});

test('expression effects stay separate from configured writes, with filters and source navigation intact', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-expression-effects.json', import.meta.url), 'utf8'));
        data.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' },
        });
        for (const [i, sample] of fixture.expressions.entries()) data.cells.push({
            id: `effect-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: sample.name },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
            message: { type: 'Expression', value: { code: sample.code, ...(sample.additionalCode ? { additionalCode: sample.additionalCode } : {}) } },
        });
        data.cells.push({
            id: 'configured-write', type: 'springcm.Step', activityName: 'UpdateVariableActivity', name: { type: 'String', value: 'Configured update' },
            icon: { path: 'variableupdate.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 450, y: 250 }, size: { width: 100, height: 70 },
            variableUpdates: { type: 'VariableUpdate', value: [{
                variableToConfigure: { type: 'Variable', value: { type: 'Xml', value: 'Payload' } },
                variableValue: { type: 'Expression', value: { code: 'return "<Root/>";' } },
            }] },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'expression-effects.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'Payload');
        assert.equal(await panel.getByRole('status').textContent(), '15 steps · 8 reads · 1 write · 14 unknown');
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 1);
        await panel.getByRole('button', { name: 'Configured update Write', exact: true }).waitFor();
        await panel.locator('.variable-trace-step > details > summary').click();
        await panel.getByText('← Expression result', { exact: true }).waitFor();

        await panel.getByLabel('Reference type').selectOption('unknown');
        assert.equal(await panel.getByRole('status').textContent(), '14 steps · 0 reads · 0 writes · 14 unknown');
        for (const summary of await panel.locator('.variable-trace-step > details > summary').all()) await summary.click();
        assert.equal(await panel.getByText('Expression operation could not be resolved.', { exact: true }).count(), 5);
        await panel.getByText('Assignment in expression; workflow effect unresolved.', { exact: true }).waitFor();
        assert.equal(await panel.getByText('Mutation of retrieved value; workflow effect unresolved.', { exact: true }).count(), 3);
        assert.equal(await panel.getByText('Mutation through a conditional value; effect on this variable unresolved.', { exact: true }).count(), 4);
        await panel.getByText('Retrieved value passed to other code; workflow effect unresolved.', { exact: true }).waitFor();
        assert.equal(await panel.locator('.variable-trace-step code').count(), 0);
        await page.waitForFunction((count) => Array.from({ length: count }, (_, i) => i).every((i) => document.querySelector(`.react-flow__node[data-id="effect-${i}"]`)?.classList.contains('variable-trace-unknown')), fixture.expressions.length);

        for (const i of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
            const sample = fixture.expressions[i];
            const effect = panel.locator('.variable-trace-step').filter({ hasText: sample.name });
            await effect.locator('.variable-trace-field-link').click();
            const expressionEditor = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
            await expressionEditor.waitFor();
            const source = expressionEditor.getByLabel('Message C# expression', { exact: true });
            assert.equal(await source.inputValue(), sample.code);
            const offset = sample.code.indexOf(sample.referenceText || (i === 3 ? 'xml.DocumentElement' : i === 4 ? '_context' : 'n.InnerXml'));
            await page.waitForFunction((offset) => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === offset, offset);
            assert.equal(await source.evaluate((element) => element.selectionStart), offset);
            await expressionEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        await panel.getByLabel('Reference type').selectOption('read');
        assert.equal(await panel.getByRole('status').textContent(), '8 steps · 8 reads · 0 writes');
        assert.deepEqual(await downloadJson(page), data);
    });
});

test('CLM value types and later uses retain accurate filters and navigable unresolved locations', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-expression-value-flow.json', import.meta.url), 'utf8'));
        const copies = JSON.parse(await fs.readFile(new URL('./fixtures/expression-copy-flow.json', import.meta.url), 'utf8'));
        const sources = JSON.parse(await fs.readFile(new URL('./fixtures/clm-expression-source-scope.json', import.meta.url), 'utf8'));
        const callables = JSON.parse(await fs.readFile(new URL('./fixtures/clm-expression-callable-effects.json', import.meta.url), 'utf8'));
        fixture.expressions.push(...copies.expressions, ...sources.expressions, ...callables.expressions);
        data.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' },
        });
        for (const [i, sample] of fixture.expressions.entries()) data.cells.push({
            id: `value-flow-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: sample.name },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
            message: { type: 'Expression', value: { code: sample.code, ...(sample.additionalCode ? { additionalCode: sample.additionalCode } : {}) } },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'clm-value-flow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'Payload');
        const reads = fixture.expressions.reduce((sum, sample) => sum + sample.expected.reads, 0);
        const effects = fixture.expressions.filter((sample) => sample.expected.operation);
        assert.equal(await panel.getByRole('status').textContent(), `${fixture.expressions.filter((sample) => sample.expected.reads || sample.expected.operation).length} steps · ${reads} reads · 0 writes · ${effects.length} unknown`);
        await panel.getByLabel('Reference type').selectOption('unknown');
        assert.equal(await panel.locator('.variable-trace-step').count(), effects.length);
        for (const name of ['Local string update', 'Local numeric update', 'Unrelated tuple field', 'Copied struct field update',
            'Inline XML text result', 'XML text result alias', 'Inline array length result', 'Boxed numeric copy',
            ...copies.expressions.filter((sample) => !sample.expected.operation).map((sample) => sample.name),
            'Replaced struct instance call', 'Replaced struct argument control'])
            assert.equal(await panel.locator('.variable-trace-step').filter({ hasText: name }).count(), 0);
        for (const name of ['Value missing property', 'XmlVariables missing property', 'assignment expression alias', 'switch statement pattern',
            'Fresh property result', 'Instance field alias', 'Inline instance field',
            'Unrelated struct member update', 'Unrelated struct member control',
            'Actual XML reference stored in struct initializer', 'Actual XML reference returned by local function',
            'Overridden XML getter through base type', 'Lambda result alias', 'Lambda inline result',
            'Local helper delegate alias', 'Conditional lambda direct source', 'Virtual scalar XML getter through base type']) {
            const sample = fixture.expressions.find((sample) => sample.name === name);
            const step = panel.locator('.variable-trace-step').filter({ hasText: name });
            await step.locator('summary').click();
            if (sample.expected.operation === 'unresolved') await step.getByText('Expression operation could not be resolved.', { exact: true }).waitFor();
            else if (sample.expected.operation === 'call') await step.getByText('Call using retrieved value; workflow effect unresolved.', { exact: true }).waitFor();
            else await step.getByText(sample.expected.conditional
                ? 'Mutation through a conditional value; effect on this variable unresolved.'
                : 'Mutation of retrieved value; workflow effect unresolved.', { exact: true }).waitFor();
            await step.locator('.variable-trace-field-link').click();
            const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
            await dialog.waitFor();
            assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), sample.code);
            await page.waitForFunction((offset) => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === offset,
                sample.code.indexOf(sample.expected.referenceText));
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        const unresolved = fixture.expressions.filter((sample) => sample.expected.diagnostic);
        assert.equal(await notes.locator('li').count(), unresolved.length);
        for (const sample of unresolved) {
            const note = notes.locator('li').filter({ has: page.getByRole('button', { name: sample.name, exact: true }) });
            await note.locator('.variable-trace-field-link').click();
            const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
            await dialog.waitFor();
            assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), sample.code);
            if (sample.expected.referencePart === 'additionalCode') {
                const field = dialog.locator('[data-field-path="data.message.value.additionalCode"]');
                assert.equal(await field.locator('pre').textContent(), sample.additionalCode);
                await page.waitForFunction(() => document.activeElement?.dataset.fieldPath === 'data.message.value.additionalCode');
                assert.equal(await field.getAttribute('data-trace-field'), 'true');
            } else await page.waitForFunction((offset) => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === offset,
                sample.code.indexOf(sample.expected.referenceText));
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        await panel.getByLabel('Reference type').selectOption('read');
        assert.equal(await panel.getByRole('status').textContent(), `${reads} steps · ${reads} reads · 0 writes`);
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
    });
});

test('unsupported uses and uncertain value sources stay visible with navigable locations', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' },
        });
        const uncertain = 'var xml = (System.Xml.XmlDocument)_context.Variables["Payload"].Value; if (DateTime.Now.Ticks > 0) xml = new System.Xml.XmlDocument(); xml.InnerXml = "<Root/>"; return null;';
        const unsupported = 'var xml = _context.Variables["Payload"].Value; var values = new object[] { xml }; return values;';
        for (const [i, code] of [uncertain, unsupported].entries()) data.cells.push({
            id: `flow-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: i === 0 ? 'Conditional reassignment' : 'Stored in an array' },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
            message: { type: 'Expression', value: { code } },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'unresolved-flow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'Payload');
        assert.equal(await panel.getByRole('status').textContent(), '2 steps · 2 reads · 0 writes · 1 unknown');
        await panel.getByLabel('Reference type').selectOption('unknown');
        assert.equal(await panel.locator('.variable-trace-step').count(), 1);
        await panel.getByRole('button', { name: 'Stored in an array Unknown', exact: true }).waitFor();
        await panel.locator('.variable-trace-step > details > summary').click();
        await panel.getByText('Use of retrieved value could not be resolved.', { exact: true }).waitFor();
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        await notes.getByText('The source of the value used here could not be resolved.', { exact: true }).waitFor();
        assert.equal(await notes.locator('li').count(), 1);
        await notes.locator('.variable-trace-field-link').click();
        const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
        await dialog.waitFor();
        assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), uncertain);
        await page.waitForFunction((offset) => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === offset,
            uncertain.indexOf('xml.InnerXml'));
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
    });
});

test('pending, failed and late expression results cannot replace the active workflow trace', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const blank = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const workflow = (name) => {
            const data = structuredClone(blank);
            data.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push({ type: 'String', value: { name } });
            data.cells.push({ id: `expression-${name}`, type: 'springcm.Step', activityName: 'LogActivity',
                icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
                name: { type: 'String', value: name }, position: { x: 250, y: 250 }, size: { width: 100, height: 70 },
                message: { type: 'Expression', value: { code: `return GetVariableValue("${name}");` } },
            });
            return { name: `${name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) };
        };
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        let requested;
        const arrived = new Promise((resolve) => { requested = resolve; });
        let allowRetry = false;
        await page.route('**/api/trace/expressions', async (route) => {
            const source = route.request().postData();
            if (source.includes('LateA')) { requested(); await held; }
            if (source.includes('RetryC') && !allowRetry) {
                return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Run pnpm compiler:build; dotnet ENOENT; DSDEBUG_CLM_EXPRESSION_URL' }) });
            }
            await route.continue();
        });
        try {
            await page.goto(url, { waitUntil: 'networkidle' });
            await openWorkflowFiles(page, workflow('LateA'));
            const editor = page.locator('[data-workflow-active="true"]');
            const panel = editor.getByRole('region', { name: 'Variable tracer' });
            await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
            await arrived;
            await panel.getByText('Analyzing references…').waitFor();
            assert.equal(await panel.getByText('No references detected.', { exact: true }).count(), 0);
            await openWorkflowFiles(page, workflow('CurrentB'));
            await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
            await selectVariable(panel, 'CurrentB');
            assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
            const completed = page.waitForResponse((response) => response.url().includes('/api/trace/expressions') && response.request().postData().includes('LateA'));
            release();
            await completed;
            assert.equal(await panel.getByLabel('Find a variable').inputValue(), 'CurrentB');
            assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
            await openWorkflowFiles(page, workflow('RetryC'));
            await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
            await panel.getByRole('alert').waitFor();
            assert.match(await panel.getByRole('alert').textContent(), /Expression analysis is unavailable\. Try again\./);
            await selectVariable(panel, 'RetryC');
            assert.equal(await panel.getByText('No references detected.', { exact: true }).count(), 0);
            await panel.getByText('Some references are unavailable.', { exact: true }).waitFor();
            const input = editor.getByPlaceholder("type 'help' for commands");
            await input.fill('variable trace RetryC');
            await input.press('Enter');
            await editor.locator('.console').getByText('Expression analysis is unavailable. Try again.', { exact: true }).waitFor();
            assert.doesNotMatch(await page.locator('body').innerText(), /pnpm|compiler:build|dotnet|ENOENT|DSDEBUG_CLM/);
            allowRetry = true;
            await panel.getByRole('button', { name: 'Retry analysis', exact: true }).click();
            await panel.getByText('Analyzing references…').waitFor({ state: 'hidden' });
            assert.equal(await panel.getByRole('alert').count(), 0);
            assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        } finally { release(); }
    });
});

for (const [name, files] of [
    ['delegate containers, XML selections and scalar copies', ['clm-expression-storage-effects.json', 'clm-expression-container-effects.json']],
    ['copied members, delegate ordering and helper storage', ['clm-expression-boundary-effects.json']],
    ['storage lifetime, distinct instances and copied delegates', ['clm-expression-storage-lifetime.json']],
    ['helper exits, stored members and copied ranges', ['expression-control-flow.json']],
    ['generic bindings, ref syntax and reordered storage', ['expression-generic-storage.json']],
    ['container operations, ref slots and helper fields', ['expression-container-operations.json']],
    ['member snapshots, instance calls and compound targets', ['expression-alias-boundaries.json']],
    ['nested receivers, method groups and tuple snapshots', ['expression-nested-storage.json']],
    ['tuple projections, delegate construction and closures', ['expression-projections-and-closures.json']],
    ['callback reachability and returned closures', ['expression-callback-reachability.json']],
    ['callback invocation order and returned delegates', ['expression-callback-invocation.json']],
]) test(`${name} keep accurate filters and source locations`, { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const fixture = { expressions: [] };
        for (const file of files) fixture.expressions.push(...JSON.parse(await fs.readFile(new URL(`./fixtures/${file}`, import.meta.url), 'utf8')).expressions);
        data.cells.find((cell) => cell.activityName === 'StartActivity').definedVariables.value.push({
            type: 'Xml', value: { name: 'Payload', displayType: 'CustomXml' },
        });
        for (const [i, sample] of fixture.expressions.entries()) data.cells.push({
            id: `storage-${i}`, type: 'springcm.Step', activityName: 'LogActivity', name: { type: 'String', value: sample.name },
            icon: { path: 'logger.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 },
            message: { type: 'Expression', value: { code: sample.code, additionalCode: sample.additionalCode } },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'clm-delegate-storage.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const panel = page.locator('[data-workflow-active="true"]').getByRole('region', { name: 'Variable tracer' });
        await page.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'Payload');
        const reads = fixture.expressions.reduce((sum, sample) => sum + sample.expected.reads, 0);
        const steps = fixture.expressions.filter(sample => sample.expected.reads || sample.expected.operation).length;
        const effects = fixture.expressions.filter((sample) => sample.expected.operation);
        assert.equal(await panel.getByRole('status').textContent(), `${steps} steps · ${reads} reads · 0 writes${effects.length ? ` · ${effects.length} unknown` : ''}`);
        await panel.getByLabel('Reference type').selectOption(effects.length ? 'unknown' : 'write');
        assert.equal(await panel.locator('.variable-trace-step').count(), effects.length);
        for (const sample of effects) {
            const step = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${sample.name} Unknown`, exact: true }) });
            await step.locator('summary').click();
            await step.getByText({ call: 'Call using retrieved value; workflow effect unresolved.',
                argument: 'Retrieved value passed to other code; workflow effect unresolved.',
                mutation: 'Mutation of retrieved value; workflow effect unresolved.' }[sample.expected.operation], { exact: true }).waitFor();
            await step.locator('.variable-trace-field-link').click();
            const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
            await dialog.waitFor();
            assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), sample.code);
            await page.waitForFunction((offset) => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === offset,
                sample.code.indexOf(sample.expected.referenceText));
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        const unresolved = fixture.expressions.flatMap(sample => (sample.expected.diagnosticTexts ||
            (sample.expected.diagnostic ? [sample.expected.diagnosticText || sample.expected.referenceText] : []))
            .map((text, noteIndex) => ({ ...sample, text, noteIndex })));
        assert.equal(await notes.locator('li').count(), unresolved.length);
        for (const sample of unresolved) {
            const note = notes.locator('li').filter({ has: page.getByRole('button', { name: sample.name, exact: true }) }).nth(sample.noteIndex);
            await note.getByText('The source of the value used here could not be resolved.', { exact: true }).waitFor();
            await note.locator('.variable-trace-field-link').click();
            const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
            await dialog.waitFor();
            assert.equal(await dialog.getByLabel('Message C# expression', { exact: true }).inputValue(), sample.code);
            await page.waitForFunction((offset) => document.activeElement instanceof HTMLTextAreaElement && document.activeElement.selectionStart === offset,
                sample.code.indexOf(sample.text));
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        await panel.getByLabel('Reference type').selectOption('read');
        assert.equal(await panel.getByRole('status').textContent(), `${reads} steps · ${reads} reads · 0 writes`);
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
    });
});

test('number-loop keys and evaluated limits retain accurate filters and navigate without changing imported fields', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-loop-effects-runtime.json', import.meta.url), 'utf8'));
        const run = fixture.runs.find(r => r.revision === '1.24');
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone(run.declarations);
        const names = ['number-loop-6 qualified limit', 'number-loop-7 uppercase qualified limit', 'number-loop-8 merge limit',
            'number-loop-9 typed limit', 'number-loop-10 counter casing', 'number-loop-11 dotted counter'];
        for (const [i, name] of names.entries()) {
            const s = run.steps.find(s => s.name === name);
            data.cells.push({ id: s.id, type: 'springcm.Step', activityName: s.activityName, ...structuredClone(s.input),
                name: { type: 'String', value: name }, icon: { path: 'for_each_loop.svg#Dark', color: '#555' }, attrs: {},
                position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        }
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'number-loops.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'Max');
        assert.equal(await panel.getByRole('status').textContent(), '3 steps · 3 reads · 0 writes');
        const step = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: names[0] + ' Read', exact: true }) });
        await step.locator(':scope > details > summary').click();
        await step.locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.loopMax.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'Variable.Max');
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        await panel.getByLabel('Reference type').selectOption('all');
        await selectVariable(panel, 'CounterCase');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 0 writes · 1 unknown');
        const counter = panel.locator('.variable-trace-step');
        await counter.locator(':scope > details > summary').click();
        await counter.locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.loopVariable.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'COUNTERCASE');
        await selectVariable(panel, 'Counter.WithDot');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 0 writes · 1 unknown');
        assert.equal(await panel.getByLabel('Variable path').count(), 0);
        await selectVariable(panel, 'Counter');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.equal(await panel.locator('.variable-trace-notes').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('condition traces distinguish Rule and Decision, preserve imported selections and separate system declarations', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-condition-runtime.json', import.meta.url), 'utf8'));
        const run = revision => fixture.runs.find(r => r.revision === revision);
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone(run('1.28').declarations);
        const samples = [
            ['1.27', 'condition-2 typed uppercase name'], ['1.27', 'condition-20 unary contains data'],
            ['1.28', 'condition-name-10 nested group extra operands'], ['1.28', 'condition-name-13 literal encoded merge'],
            ['1.28', 'condition-name-11 typed string merge spelling'], ['1.28', 'condition-name-0 dotted scalar key'],
            ['1.29', 'decision-5 qualified text'], ['1.29', 'decision-15 typed system local collision'],
        ];
        for (const [i, [revision, name]] of samples.entries()) {
            const s = run(revision).steps.find(s => s.name === name);
            data.cells.push({ id: s.id, type: 'springcm.Diamond', activityName: s.activityName, ...structuredClone(s.input),
                name: { type: 'String', value: name }, icon: { path: 'rule.svg#Dark', color: '#555' }, attrs: {},
                position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        }
        data.cells.push({ id: 'local-date', type: 'springcm.Diamond', activityName: 'RuleActivity',
            name: { type: 'String', value: 'Local date' }, icon: { path: 'rule.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 1300 }, size: { width: 100, height: 70 },
            condition: { type: 'Condition', value: { conditions: [{ leftOperand: { type: 'Variable', value: { type: 'String', value: 'Date' } },
                comparisonOperator: 'equals', rightOperand: { type: 'String', value: 'LOCAL_DATE' } }], logicalOperator: '' } },
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'conditions.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'Token');
        assert.equal(await panel.getByRole('status').textContent(), '5 steps · 5 reads · 0 writes');
        const upper = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: samples[0][1] + ' Read', exact: true }) });
        await upper.locator(':scope > details > summary').click();
        await upper.locator('.variable-trace-field-link').click();
        const dialog = page.getByRole('dialog', { name: 'Configure Conditions', exact: true });
        await dialog.waitFor();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.condition.value.conditions.0.leftOperand.value.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'TOKEN');
        assert.equal(await dialog.getByLabel('Left operand variable', { exact: true }).inputValue(), 'TOKEN');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        await notes.locator('li').filter({ has: page.getByRole('button', { name: 'condition-name-0 dotted scalar key', exact: true }) })
            .locator('.variable-trace-field-link').click();
        await dialog.waitFor();
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Left operand variable');
        assert.equal(await page.locator(':focus').inputValue(), 'Token.Value');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await selectVariable(panel, 'Other');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), 'condition-20 unary contains data');
        const unary = panel.locator('.variable-trace-step');
        await unary.locator(':scope > details > summary').click();
        await unary.locator('.variable-trace-field-link').click();
        await dialog.waitFor();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.condition.value.conditions.0.rightOperand.value.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'Other');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await selectVariable(panel, 'Date');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), 'Local date');
        await selectVariable(panel, 'Date (System)');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), 'decision-15 typed system local collision');
        assert.doesNotMatch(await panel.innerText(), /declared more than once/);
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('Decision output traces preserve full destinations, computed input reads and imported chooser navigation', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-output-xpath-runtime.json', import.meta.url), 'utf8'));
        const run = revision => fixture.runs.find(r => r.revision === revision);
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone(run('1.33').declarations);
        const samples = [['1.33', 1], ['1.33', 4], ['1.33', 7], ['1.33', 13], ['1.33', 10], ['1.35', 12]]
            .map(([revision, n]) => run(revision).steps.find(s => s.activityName === 'DecisionActivity' && s.name.startsWith(`output-${n} `)));
        for (const [i, s] of samples.entries()) data.cells.push({ id: s.id, type: 'springcm.Diamond', activityName: s.activityName,
            ...structuredClone(s.input), name: { type: 'String', value: s.name }, icon: { path: 'rule.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'output-traces.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        const reveal = async name => {
            const row = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${name} Write`, exact: true }) });
            await row.locator(':scope > details > summary').click();
            await row.locator('.variable-trace-field-link').click();
        };
        await selectVariable(panel, 'Result');
        assert.equal(await panel.getByRole('status').textContent(), '2 steps · 0 reads · 2 writes');
        await reveal(samples[0].name);
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.outputDecision.value.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'RESULT');
        assert.equal(await editor.getByLabel('Output variable', { exact: true }).locator('option:checked').textContent(), 'RESULT');
        await reveal(samples[2].name);
        await page.waitForFunction(() => document.activeElement?.tagName === 'SELECT' && document.activeElement?.closest('[data-field-path="data.outputDecision.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'Result');
        await selectVariable(panel, 'Result.Child');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 1 write');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), samples[1].name);
        await selectVariable(panel, 'System.Result');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 1 write');
        await selectVariable(panel, 'Target');
        assert.equal(await panel.getByRole('status').textContent(), '2 steps · 2 reads · 0 writes');
        const expression = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${samples[5].name} Read`, exact: true }) });
        await expression.locator(':scope > details > summary').click();
        await expression.locator('.variable-trace-field-link').click();
        const dialog = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
        await dialog.waitFor();
        await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement);
        assert.equal(await page.locator(':focus').inputValue(), samples[5].input.outputDecision.value.code);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
        assert.doesNotMatch(await panel.innerText(), /pnpm|npm|edgesOut|stack trace|build failed/i);
        await panel.getByLabel('Reference type').selectOption('all');
        await selectVariable(panel, 'Result');
        const direct = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${samples[2].name} Write`, exact: true }) });
        if (await direct.locator(':scope > details').getAttribute('open') === null) await direct.locator(':scope > details > summary').click();
        await direct.locator('.variable-trace-field-link').click();
        await editor.getByLabel('Output variable', { exact: true }).selectOption('Result.Child');
        const changed = await downloadJson(page);
        assert.deepEqual(changed.cells.find(c => c.id === samples[2].id).outputDecision, { type: 'String', value: 'Result.Child' });
        await page.getByLabel('Undo workflow change', { exact: true }).click();
        assert.deepEqual(await downloadJson(page), data);
    });
});

test('XPath traces separate source names, XPath text and output selections without altering imported fields', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-output-xpath-runtime.json', import.meta.url), 'utf8'));
        const run = revision => fixture.runs.find(r => r.revision === revision);
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone(run('1.40').declarations);
        const samples = [
            ['1.40', 'xpath-persistence-0 '], ['1.34', 'xpath-input-10 '], ['1.34', 'xpath-input-11 '],
            ['1.37', 'xpath-output-1 '], ['1.37', 'xpath-output-3 '],
        ].map(([revision, prefix]) => run(revision).steps.find(s => s.activityName === 'EvaluateXPathActivity' && s.name.startsWith(prefix)));
        const declarations = data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value;
        for (const declaration of run('1.37').declarations) if (!declarations.some(d => d.value.name === declaration.value.name))
            declarations.push(structuredClone(declaration));
        for (const [i, s] of samples.entries()) data.cells.push({ id: s.id, type: 'springcm.Diamond', activityName: s.activityName,
            ...structuredClone(s.input), name: { type: 'String', value: s.name }, icon: { path: 'rule.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'xpath-traces.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'Payload.Root');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        const source = panel.locator('.variable-trace-step');
        await source.locator(':scope > details > summary').click();
        await source.locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(), 'Payload.Root');
        await selectVariable(panel, 'Path');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), samples[1].name);
        await panel.locator('.variable-trace-step > details > summary').click();
        await panel.locator('.variable-trace-step .variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.xPath.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'Variable.Path');
        await selectVariable(panel, 'Result');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 1 write');
        await panel.locator('.variable-trace-step > details > summary').click();
        await panel.locator('.variable-trace-step .variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.outputXmlVariable.value.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'RESULT');
        assert.equal(await editor.getByLabel('Output variable', { exact: true }).locator('option:checked').textContent(), 'RESULT');
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        await notes.locator('li').filter({ has: page.getByRole('button', { name: samples[4].name, exact: true }) }).locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Output variable');
        assert.equal(await page.locator(':focus').inputValue(), 'Variable.Result');
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('conversion traces distinguish source paths, full XML keys and local prefixed selections in the editor', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-conversion-runtime.json', import.meta.url), 'utf8'));
        const run = revision => fixture.runs.find(r => r.revision === revision);
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const start = data.cells.find(c => c.activityName === 'StartActivity');
        start.definedVariables.value = structuredClone(run('1.41').declarations);
        const samples = [['1.41', 'convert-input-1 '], ['1.41', 'convert-input-5 '], ['1.41', 'convert-input-26 '],
            ['1.41', 'convert-input-42 '], ['1.42', 'convert-output-5 '], ['1.41', 'convert-input-30 '], ['1.43', 'convert-path-36 ']]
            .map(([revision, prefix]) => run(revision).steps.find(s => s.activityName === 'ConvertJsonToXmlActivity' && s.name.startsWith(prefix)));
        for (const [revision, names] of [['1.42', ['Source5', 'Result.Child']], ['1.43', ['System']]])
            for (const declaration of run(revision).declarations.filter(d => names.includes(d.value.name))) start.definedVariables.value.push(structuredClone(declaration));
        for (const [i, s] of samples.entries()) data.cells.push({ id: s.id, type: 'springcm.Step', activityName: s.activityName,
            ...structuredClone(s.input), name: { type: 'String', value: s.name }, icon: { path: 'generic.svg#Dark', color: '#555' }, attrs: {},
            position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'conversion-traces.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        const reveal = async (s, access = 'Read') => {
            const row = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${s.name} ${access}`, exact: true }) });
            await row.locator(':scope > details > summary').click();
            await row.locator('.variable-trace-field-link').click();
        };
        await selectVariable(panel, 'JsonSource');
        assert.equal(await panel.getByRole('status').textContent(), '2 steps · 2 reads · 0 writes');
        await reveal(samples[0]);
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(), 'JSONSOURCE');
        assert.equal(await editor.locator('[data-field-root][data-field-path="data.xmlToJsonVariable.value"]').count(), 0);
        await reveal(samples[1]);
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(), 'JsonSource.Child');
        await selectVariable(panel, 'Payload.Child');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        await reveal(samples[2]);
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.xmlToJsonVariable.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'Payload.Child');
        assert.equal(await editor.locator('[data-field-root][data-field-path="data.jsonToXmlVariable.value"]').count(), 0);
        await selectVariable(panel, 'Payload');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), samples[3].name);
        await selectVariable(panel, 'Result.Child');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 1 write');
        await reveal(samples[4], 'Write');
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Output variable');
        assert.equal(await page.locator(':focus').inputValue(), 'Result.Child');
        await selectVariable(panel, 'XmlSourceName');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        await notes.locator('li').filter({ has: page.getByRole('button', { name: samples[5].name, exact: true }) }).locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(), '<%#Variable.XmlSourceName%>');
        await selectVariable(panel, 'System');
        assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        assert.equal(await panel.locator('.variable-trace-step-title > span:first-child').textContent(), samples[6].name);
        await panel.getByLabel('Reference type').selectOption('write');
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.doesNotMatch(await panel.innerText(), /pnpm|npm|edgesOut|stack trace|build failed/i);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('user lookup traces retain activity-specific reads and navigate to unchanged imported selections', { timeout: 90000 }, async () => {
    await withDesigner(async ({page,url}) => {
        page.setDefaultTimeout(10000);
        const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/clm-user-runtime.json',import.meta.url),'utf8'));
        const run=revision=>fixture.runs.find(r=>r.revision===revision);
        const data=JSON.parse(await fs.readFile(emptyPath,'utf8'));
        data.cells.find(c=>c.activityName==='StartActivity').definedVariables.value=structuredClone(run('1.47').declarations);
        const samples=[['1.47','user-input-3 '],['1.48','user-format-22 '],['1.47','user-input-27 '],['1.47','user-input-18 '],['1.47','user-input-17 '],['1.47','user-input-28 '],['1.47','user-input-9 ']]
            .map(([revision,prefix])=>run(revision).steps.find(s=>['ResourceVariableActivity','FindUserActivity'].includes(s.activityName)&&s.name.startsWith(prefix)));
        for(const [i,s] of samples.entries())data.cells.push({id:s.id,type:'springcm.Step',activityName:s.activityName,...structuredClone(s.input),name:{type:'String',value:s.name},icon:{path:'generic.svg#Dark',color:'#555'},attrs:{},position:{x:250,y:150+i*130},size:{width:100,height:70}});
        await page.goto(url,{waitUntil:'networkidle'});
        await openWorkflowFiles(page,{name:'user-inputs.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
        const editor=page.locator('[data-workflow-active="true"]');await editor.getByRole('tab',{name:'Trace',exact:true}).click();
        const panel=editor.getByRole('region',{name:'Variable tracer'});
        const reveal=async s=>{
            const row=panel.locator('.variable-trace-step').filter({has:page.getByRole('button',{name:s.name+' Read',exact:true})});
            await row.locator(':scope > details > summary').click();await row.locator('.variable-trace-field-link').click();
        };
        await selectVariable(panel,'ActorUid');assert.equal(await panel.getByRole('status').textContent(),'4 steps · 4 reads · 0 writes');
        await reveal(samples[0]);await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(),'ACTORUID');
        await reveal(samples[1]);
        const chooser=page.getByRole('dialog',{name:'Select Users',exact:true});await chooser.waitFor();
        await page.waitForFunction(()=>document.activeElement?.closest('[data-field-path="data.to.value.0.value.value"]'));
        assert.equal(await page.locator(':focus').inputValue(),'ACTORUID');
        await chooser.getByRole('button',{name:'Cancel',exact:true}).click();await chooser.waitFor({state:'hidden'});
        await reveal(samples[2]);await page.waitForFunction(()=>document.activeElement?.value==='Variable.ActorUid');
        await reveal(samples[6]);await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='User');
        assert.equal(await page.locator(':focus').inputValue(),'Variable.ActorUid');
        await selectVariable(panel,'ActorEmail');assert.equal(await panel.getByRole('status').textContent(),'1 step · 1 read · 0 writes');
        await reveal(samples[4]);await chooser.waitFor();
        await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Email Address');
        assert.equal(await page.locator(':focus').inputValue(),'Variable.ActorEmail');
        await chooser.getByRole('button',{name:'Cancel',exact:true}).click();await chooser.waitFor({state:'hidden'});
        await selectVariable(panel,'ActorName');assert.equal(await panel.getByRole('status').textContent(),'1 step · 1 read · 0 writes');
        await reveal(samples[3]);await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(),'<%#Variable.ActorName%>');
        const notes=panel.locator('.variable-trace-notes');await notes.locator('summary').click();
        const note=notes.locator('li').filter({has:page.getByRole('button',{name:samples[5].name,exact:true})});
        await note.locator('.variable-trace-field-link').click();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Workflow variable');
        assert.equal(await page.locator(':focus').inputValue(),'ActorUid');
        assert.doesNotMatch(await panel.innerText(),/pnpm|npm|edgesOut|build failed|stack trace/i);
        assert.deepEqual(await downloadJson(page),data);assert.equal(await page.getByLabel('Undo workflow change',{exact:true}).isDisabled(),true);
    });
});

test('user output traces navigate to original selectors while retaining paths, keys and XML destination identity', { timeout: 90000 }, async () => {
    await withDesigner(async ({page,url})=>{
        page.setDefaultTimeout(10000);
        const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/clm-user-output-runtime.json',import.meta.url),'utf8'));
        const run=revision=>fixture.runs.find(r=>r.revision===revision);
        const data=JSON.parse(await fs.readFile(emptyPath,'utf8')),start=data.cells.find(c=>c.activityName==='StartActivity');
        start.definedVariables.value=structuredClone(run('1.49').declarations);
        const pick=(revision,n)=>{const r=run(revision),c=r.cases[n];return r.steps.find(s=>s.name===c.id+' '+c.name&&s.activityName===c.activityName);};
        const samples=[pick('1.49',31),pick('1.49',84),pick('1.49',74),pick('1.50',62),pick('1.49',94),pick('1.51',17),pick('1.50',14)];
        for(const [revision,names]of [['1.50',['CaseDestination62','Destination14']],['1.51',['Destination17','XmlVariables.Destination17','JsonSource']]])
            for(const d of run(revision).declarations.filter(d=>names.includes(d.value.name)))start.definedVariables.value.push(structuredClone(d));
        for(const [i,s]of samples.entries())data.cells.push({id:s.id,type:'springcm.Step',activityName:s.activityName,...structuredClone(s.input),name:{type:'String',value:s.name},icon:{path:'generic.svg#Dark',color:'#555'},attrs:{},position:{x:250,y:150+i*130},size:{width:100,height:70}});
        await page.goto(url,{waitUntil:'networkidle'});
        await openWorkflowFiles(page,{name:'user-outputs.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
        const editor=page.locator('[data-workflow-active="true"]');await editor.getByRole('tab',{name:'Trace',exact:true}).click();
        const panel=editor.getByRole('region',{name:'Variable tracer'});
        const reveal=async(s,access='Write')=>{const row=panel.locator('.variable-trace-step').filter({has:page.getByRole('button',{name:s.name+' '+access,exact:true})});await row.locator(':scope > details > summary').click();await row.locator('.variable-trace-field-link').click();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Output variable');};
        for(const [n,name,stored]of [[0,'Result31','Result31.Root.Slot'],[1,'Result84.Root.Slot','Result84.Root.Slot'],[2,'System.Result74','Result74'],[3,'CaseDestination62','CASEDESTINATION62'],[5,'Destination17','XmlVariables.Destination17'],[6,'Destination14','XmlVariables.Variable.Destination14']]){
            await selectVariable(panel,name);assert.equal(await panel.getByRole('status').textContent(),'1 step · 0 reads · 1 write');
            await reveal(samples[n]);assert.equal(await page.locator(':focus').inputValue(),stored);
        }
        await selectVariable(panel,'Result84');await panel.getByText('No references detected.',{exact:true}).waitFor();
        await selectVariable(panel,'XmlVariables.Destination17');await panel.getByText('No references detected.',{exact:true}).waitFor();
        await selectVariable(panel,'Target94');assert.equal(await panel.getByRole('status').textContent(),'1 step · 1 read · 0 writes');
        await reveal(samples[4],'Read');assert.equal(await page.locator(':focus').inputValue(),'<%#Variable.Target94%>');
        const notes=panel.locator('.variable-trace-notes');await notes.locator('summary').click();
        await notes.locator('li').filter({has:page.getByRole('button',{name:samples[4].name,exact:true})}).locator('.variable-trace-field-link').click();
        await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Output variable');
        assert.equal(await page.locator(':focus').inputValue(),'<%#Variable.Target94%>');
        await panel.getByLabel('Reference type').selectOption('write');assert.equal(await panel.locator('.variable-trace-step').count(),0);
        assert.doesNotMatch(await panel.innerText(),/pnpm|npm|edgesOut|build failed|stack trace/i);
        assert.deepEqual(await downloadJson(page),data);assert.equal(await page.getByLabel('Undo workflow change',{exact:true}).isDisabled(),true);
    });
});


test('generic unresolved selectors stay navigable without invented variables or workflow edits', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const start = data.cells.find(c => c.activityName === 'StartActivity');
        start.definedVariables.value = ['A', 'Target'].map(name => ({ type: 'String', value: { name, displayName: name, displayType: 'Text', editableValue: true } }));
        const samples = [
            { id: 'computed', name: 'Computed folder output', activityName: 'CreateFolderActivity', outputFolders: { type: 'Variable', value: { type: 'String', value: '<%#Variable.Target%>' } } },
            { id: 'future', name: 'Unsupported folder output', activityName: 'CreateFolderActivity', outputFolders: { type: 'Variable', value: { type: 'FutureSelector', value: 'A' } } },
        ];
        for (const [i, s] of samples.entries()) data.cells.push({ ...s, type: 'springcm.Step', name: { type: 'String', value: s.name }, icon: { path: 'generic.svg#Dark', color: '#555' }, attrs: {}, position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'unresolved-selections.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'A');
        await panel.getByText('No references detected.', { exact: true }).waitFor();
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        const notes = panel.locator('.variable-trace-notes');
        await notes.locator('summary').click();
        for (const [i, expected] of ['<%#Variable.Target%>', 'A'].entries()) {
            const note = notes.locator('li').filter({ has: page.getByRole('button', { name: samples[i].name, exact: true }) });
            await note.locator('.variable-trace-field-link').click();
            await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Output variable');
            assert.equal(await page.locator(':focus').inputValue(), expected);
        }
        await selectVariable(panel, 'Target');
        await panel.getByText('No references detected.', { exact: true }).waitFor();
        assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.deepEqual(await downloadJson(page), data);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('HTTP output traces retain distinct destination rules and navigate to original selectors', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-http-output-runtime.json', import.meta.url), 'utf8'));
        const run = revision => fixture.runs.find(r => r.revision === revision);
        const pick = (revision, id) => { const r = run(revision), c = r.cases.find(c => c.id === id); return r.steps.find(s => s.name === c.id + ' ' + c.name && s.activityName === 'HttpClientActivity'); };
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8')), start = data.cells.find(c => c.activityName === 'StartActivity');
        start.definedVariables.value = structuredClone(run('1.57').declarations);
        const samples = [pick('1.57', 'http-format-31'), pick('1.57', 'http-format-35'), pick('1.57', 'http-format-41'), pick('1.57', 'http-format-42'), pick('1.58', 'http-format-14')];
        const names = ['Response14', 'XmlVariables.Response14', 'Code14', 'XmlVariables.Code14', 'Headers14', 'XmlVariables.Headers14'];
        start.definedVariables.value.push(...structuredClone(run('1.58').declarations.filter(d => names.includes(d.value.name))));
        for (const [i, s] of samples.entries()) data.cells.push({ id: s.id, type: 'springcm.Step', activityName: s.activityName, ...structuredClone(s.input), name: { type: 'String', value: s.name }, icon: { path: 'generic.svg#Dark', color: '#555' }, attrs: {}, position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'http-output-traces.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]'); await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        for (const [name, field, stored] of [
            ['Response0', 'responseVariable', 'RESPONSE0'], ['Response4.Root.Slot', 'responseVariable', 'Response4.Root.Slot'],
            ['XmlVariables.Response9', 'responseVariable', 'XmlVariables.XmlVariables.Response9'],
            ['Headers9', 'responseHeadersXmlVariable', 'XmlVariables.XmlVariables.Headers9'],
            ['Response14', 'responseVariable', 'XmlVariables.Response14'], ['XmlVariables.Code14', 'responseStatusCodeVariable', 'XmlVariables.Code14'],
        ]) {
            await selectVariable(panel, name); assert.equal(await panel.getByRole('status').textContent(), '1 step · 0 reads · 1 write');
            const details = panel.locator('.variable-trace-step > details');
            if (await details.getAttribute('open') === null) await details.locator('summary').click();
            await panel.locator('.variable-trace-step .variable-trace-field-link').click();
            await page.waitForFunction(path => document.activeElement?.closest(`[data-field-path="data.${path}.value.value"]`), field);
            assert.equal(await page.locator(':focus').inputValue(), stored);
        }
        await selectVariable(panel, 'Response4'); await panel.getByText('No references detected.', { exact: true }).waitFor();
        await selectVariable(panel, 'TargetResponse10'); assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
        await panel.locator('.variable-trace-step > details > summary').click(); await panel.locator('.variable-trace-step .variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.closest('[data-field-path="data.responseVariable.value.value"]'));
        assert.equal(await page.locator(':focus').inputValue(), '<%#Variable.TargetResponse10%>');
        await panel.getByLabel('Reference type').selectOption('write'); assert.equal(await panel.locator('.variable-trace-step').count(), 0);
        assert.doesNotMatch(await panel.innerText(), /pnpm|npm|edgesOut|build failed|stack trace/i);
        assert.deepEqual(await downloadJson(page), data); assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('HTTP text reads and computed outputs navigate to stored fields without changing the workflow', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        page.setDefaultTimeout(10000);
        const input = JSON.parse(await fs.readFile(new URL('./fixtures/clm-http-input-runtime.json', import.meta.url), 'utf8')).runs.find(r => r.revision === '1.68');
        const output = JSON.parse(await fs.readFile(new URL('./fixtures/clm-http-output-runtime.json', import.meta.url), 'utf8')).runs.find(r => r.revision === '1.69');
        const pick = (r, prefix) => r.steps.find(s => s.activityName === 'HttpClientActivity' && s.name.startsWith(prefix + ' '));
        const samples = [80, 90, 2, 40, 83].map(n => pick(input, 'http-field-' + n));
        samples.push(pick(output, 'http-format-6'), pick(output, 'http-format-14'));
        const data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        const declarations = new Map([...input.declarations, ...output.declarations].map(d => [d.value.name, d]));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone([...declarations.values()]);
        for (const [i, s] of samples.entries()) data.cells.push({ id: s.id, type: 'springcm.Step', activityName: s.activityName,
            ...structuredClone(s.input), name: { type: 'String', value: s.name }, icon: { path: 'generic.svg#Dark', color: '#555' },
            attrs: {}, position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'http-text-traces.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]'); await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        for (const [name, access, path, stored] of [
            ['HttpInput80', 'read', 'headers.value.1.inputName', 'Variable.HttpInput80'],
            ['HttpInput90', 'read', 'headers.value.1.inputValue', '<%#Variable.HttpInput90%>'],
            ['HttpInput40', 'read', 'responseEncoding.value.code', 'return GetVariableValue("HttpInput40");'],
            ['XmlVariables.Code6', 'write', 'responseStatusCodeVariable.value', 'XmlVariables.XmlVariables.Code6'],
            ['Headers6', 'write', 'responseHeadersXmlVariable.value', 'XmlVariables.XmlVariables.Headers6'],
            ['TargetResponse14', 'read', 'responseVariable.value.code', 'return GetVariableValue("TargetResponse14");'],
        ]) {
            await selectVariable(panel, name);
            assert.equal(await panel.getByRole('status').textContent(), access === 'read' ? '1 step · 1 read · 0 writes' : '1 step · 0 reads · 1 write');
            const details = panel.locator('.variable-trace-step > details');
            if (await details.getAttribute('open') === null) await details.locator('summary').click();
            await panel.locator('.variable-trace-step .variable-trace-field-link').click();
            await page.waitForFunction(path => document.activeElement?.closest(`[data-field-path="data.${path}"]`), path);
            assert.equal(await page.locator(':focus').inputValue(), stored);
            const dialog = page.getByRole('dialog');
            if (await dialog.count()) { await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog.waitFor({ state: 'hidden' }); }
        }
        for (const name of ['HttpInput2', 'HttpInput83']) {
            await selectVariable(panel, name); await panel.getByText('No references detected.', { exact: true }).waitFor();
        }
        assert.doesNotMatch(await panel.innerText(), /pnpm|npm|edgesOut|build failed|stack trace/i);
        assert.deepEqual(await downloadJson(page), data); assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('workflow kickoff traces distinguish full keys and navigate to the original imported selections', { timeout: 90000 }, async () => {
    await withDesigner(async ({page,url}) => {
        const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/clm-workflow-kickoff-runtime.json',import.meta.url),'utf8'));
        const r=fixture.runs.find(r => r.revision==='1.75');
        const data=JSON.parse(await fs.readFile(emptyPath,'utf8'));
        data.cells.find(c => c.activityName==='StartActivity').definedVariables.value=structuredClone(r.declarations);
        const samples=[21,27,29,31,36].map(n => r.steps.find(s => s.activityName==='WorkflowActivity'&&s.name.startsWith('workflow-kickoff-'+n+' ')));
        for(const [i,s]of samples.entries())data.cells.push({id:s.id,type:'springcm.Step',activityName:s.activityName,...structuredClone(s.input),name:{type:'String',value:s.name},icon:{path:'generic.svg#Dark',color:'#555'},attrs:{},position:{x:250,y:150+i*130},size:{width:100,height:70}});
        await page.goto(url,{waitUntil:'networkidle'});await openWorkflowFiles(page,{name:'workflow-kickoff.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
        const editor=page.locator('[data-workflow-active="true"]');await editor.getByRole('tab',{name:'Trace',exact:true}).click();
        const panel=editor.getByRole('region',{name:'Variable tracer'});
        for(const [name,index,stored,count]of [['Payload',0,'Payload',2],['Payload',1,'PAYLOAD',2],['P&#97;yload',2,'P&amp;#97;yload',1],['Payload.Child',3,'Payload.Child',1],['Selector',4,'<%#Variable.Selector%>',1]]){
            await selectVariable(panel,name);assert.equal(await panel.getByRole('status').textContent(),count===1?'1 step · 1 read · 0 writes':'2 steps · 2 reads · 0 writes');
            const row=panel.locator('.variable-trace-step').filter({has:page.getByRole('button',{name:samples[index].name+' Read',exact:true})});
            const details=row.locator(':scope > details');if(await details.getAttribute('open')===null)await details.locator('summary').click();
            await row.locator('.variable-trace-field-link').click();
            await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Workflow variable'&&
                document.activeElement.closest('[data-field-path="data.parameterVariableName.value"]'));
            assert.equal(await page.locator(':focus').inputValue(),stored);
        }
        await panel.getByLabel('Reference type').selectOption('write');assert.equal(await panel.locator('.variable-trace-step').count(),0);
        assert.doesNotMatch(await panel.innerText(),/pnpm|npm|edgesOut|build failed|stack trace|rate.limit/i);
        assert.deepEqual(await downloadJson(page),data);assert.equal(await page.getByLabel('Undo workflow change',{exact:true}).isDisabled(),true);
    });
});

test('child variable traces navigate to the selected collection entry without changing its stored name', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-workflow-variables-runtime.json', import.meta.url), 'utf8'));
        const r = fixture.runs[0], data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone(r.declarations);
        const samples = [18, 21, 22, 30, 14].map(n => r.steps.find(s => s.activityName === 'WorkflowActivity' && s.name.startsWith('workflow-pass-' + n + ' ')));
        for (const [i, s] of samples.entries()) data.cells.push({ id: s.id, type: 'springcm.Step', activityName: s.activityName, ...structuredClone(s.input), name: { type: 'String', value: s.name }, icon: { path: 'generic.svg#Dark', color: '#555' }, attrs: {}, position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'workflow-variable-passing.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]'); await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        for (const [name, i, stored] of [['Payload.Child', 0, 'Payload.Child'], ['Payload', 1, 'PAYLOAD'], ['P&#97;yload', 2, 'P&#97;yload'], ['Selector', 3, '<%#Variable.Selector%>']]) {
            await selectVariable(panel, name); assert.equal(await panel.getByRole('status').textContent(), '1 step · 1 read · 0 writes');
            const row = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: samples[i].name + ' Read', exact: true }) });
            await row.locator(':scope > details > summary').click(); await row.locator('.variable-trace-field-link').click();
            await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Workflow variable' && document.activeElement.closest('[data-field-path="data.variables.value.0"]'));
            assert.equal(await page.locator(':focus').inputValue(), stored);
        }
        const notes = panel.locator('.variable-trace-notes'); await notes.locator('summary').click();
        const note = notes.locator('li').filter({ has: page.getByRole('button', { name: samples[4].name, exact: true }) });
        await note.locator('.variable-trace-field-link').click();
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Workflow variable' && document.activeElement.closest('[data-field-path="data.variables.value.0"]'));
        assert.equal(await page.locator(':focus').inputValue(), 'Payload');
        assert.doesNotMatch(await panel.innerText(), /pnpm|edgesOut|build failed|stack trace/);
        assert.deepEqual(await downloadJson(page), data); assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});

test('parent input traces distinguish a full key from an XML path and focus the original value', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-parent-update-runtime.json', import.meta.url), 'utf8'));
        const r = fixture.runs[0], data = JSON.parse(await fs.readFile(emptyPath, 'utf8'));
        data.cells.find(c => c.activityName === 'StartActivity').definedVariables.value = structuredClone(r.childDeclarations);
        const samples = [17, 18, 21, 25, 27].map(n => r.cases[n]);
        for (const [i, c] of samples.entries()) data.cells.push({ ...structuredClone(c.step), position: { x: 250, y: 150 + i * 130 }, size: { width: 100, height: 70 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'workflow-parent-inputs.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const editor = page.locator('[data-workflow-active="true"]'); await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        for (const [name, i, stored, count] of [['Payload.Root.Marker', 0, 'Payload.Root.Marker', 1], ['Payload', 1, 'Payload.Child', 1], ['Token', 2, 'TOKEN', 3], ['Token', 3, 'Variable.Token', 3], ['Token', 4, '<%#Variable.Token%>', 3]]) {
            await selectVariable(panel, name);
            assert.equal(await panel.getByRole('status').textContent(), count === 1 ? '1 step · 1 read · 0 writes' : '3 steps · 3 reads · 0 writes');
            const row = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: samples[i].step.name.value + ' Read', exact: true }) });
            const details = row.locator(':scope > details'); if (await details.getAttribute('open') === null) await details.locator('summary').click();
            assert.match(await details.innerText(), new RegExp('Parent target: ' + samples[i].target));
            await row.locator('.variable-trace-field-link').click();
            await page.waitForFunction(() => ['New Variable Value', 'New Variable Value variable'].includes(document.activeElement?.getAttribute('aria-label')) &&
                document.activeElement.closest('[data-field-path^="data.variableUpdates.value.0.variableValue"]'));
            assert.equal(await page.locator(':focus').inputValue(), stored);
            await page.getByRole('dialog', { name: 'Configure Parent Variable Updates', exact: true })
                .getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        assert.deepEqual(await downloadJson(page), data); assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
