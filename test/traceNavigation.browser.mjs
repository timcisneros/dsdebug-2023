import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { withDesigner, openWorkflowFiles, downloadJson } from './browserHarness.mjs';

const fixturePath = new URL('../data/data.json', import.meta.url).pathname;
const selectVariable = async (panel, name) => {
    await panel.getByText('Analyzing references…', { exact: true }).waitFor({ state: 'hidden' });
    await panel.getByLabel('Find a variable').fill(name);
    await panel.locator('.variable-trace-choice').click();
};
const revealReferences = async (step) => {
    if (!await step.locator(':scope > details').evaluate((element) => element.open)) {
        await step.locator(':scope > details > summary').click();
    }
};
const assertCentered = async (page) => {
    await page.waitForFunction(() => {
        const editor = document.querySelector('[data-workflow-active="true"]');
        const node = editor.querySelector('.react-flow__node.selected')?.getBoundingClientRect();
        const canvas = editor.querySelector('.react-flow').getBoundingClientRect();
        return node && Math.abs(node.x + node.width / 2 - canvas.x - canvas.width / 2) < 2 &&
            Math.abs(node.y + node.height / 2 - canvas.y - canvas.height / 2) < 2 &&
            node.x >= canvas.x && node.right <= canvas.right;
    }).catch(async (error) => {
        const geometry = await page.locator('[data-workflow-active="true"]').evaluate((editor) => ({
            node: editor.querySelector('.react-flow__node.selected')?.getBoundingClientRect().toJSON(),
            canvas: editor.querySelector('.react-flow').getBoundingClientRect().toJSON(),
            viewport: editor.querySelector('.react-flow__viewport').style.transform,
        }));
        throw new Error(JSON.stringify(geometry), { cause: error });
    });
    await page.waitForFunction(async () => {
        const viewport = document.querySelector('[data-workflow-active="true"] .react-flow__viewport');
        const before = viewport.style.transform;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return viewport.style.transform === before;
    });
};
const assertFocusedField = async (page, path) => {
    await page.waitForFunction((path) => {
        const target = [...document.querySelectorAll('[data-trace-field="true"]')]
            .find((element) => element.dataset.fieldPath === path);
        return target && target.contains(document.activeElement);
    }, path);
};

test('trace clicks reveal settings, nested fields and expressions without editing the workflow', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        page.setDefaultTimeout(10000);
        const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
        await page.setViewportSize({ width: 1100, height: 900 });
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, fixturePath);
        const editor = page.locator('[data-workflow-active="true"]');
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        await selectVariable(panel, 'VendorEmail');
        const steps = panel.locator('.variable-trace-step');
        await steps.first().locator('.variable-trace-step-title').click();
        await editor.getByRole('region', { name: 'Step settings' }).waitFor();
        await assertCentered(page);
        assert.equal(await panel.isVisible(), true, 'Opening settings hid the tracer.');
        assert.equal(await panel.getByLabel('Find a variable').inputValue(), 'VendorEmail');
        const selectedStep = await editor.locator('.react-flow__node.selected').getAttribute('data-id');
        await panel.getByLabel('Reference type', { exact: true }).selectOption('read');
        await page.waitForFunction((id) =>
            document.querySelector('[data-workflow-active="true"] .react-flow__node.selected')?.dataset.id === id,
        selectedStep);
        await panel.getByLabel('Reference type', { exact: true }).selectOption('all');
        const panelBounds = await panel.boundingBox();
        assert.ok(panelBounds.width > 250, 'Opening settings collapsed the tracer.');
        await editor.getByLabel('Hide step settings', { exact: true }).click();
        await steps.last().locator('.variable-trace-step-title').click();
        await editor.getByRole('region', { name: 'Step settings' }).waitFor();
        await assertCentered(page);
        const previousSelection = await editor.locator('.react-flow__node.selected').getAttribute('data-id');
        const previousViewport = await editor.locator('.react-flow__viewport').getAttribute('style');
        await revealReferences(steps.first());
        const location = steps.first().locator('.variable-trace-location').first();
        assert.equal(await editor.locator('.react-flow__node.selected').getAttribute('data-id'), previousSelection, 'A disclosure navigated to another step.');
        assert.equal(await editor.locator('.react-flow__viewport').getAttribute('style'), previousViewport, 'A disclosure moved the canvas.');

        await location.getByRole('button', { name: 'Variable Updates [3] › Variable', exact: true }).click();
        const updateDialog = page.getByRole('dialog', { name: 'Configure Variable Updates', exact: true });
        await updateDialog.waitFor();
        await assertFocusedField(page, 'data.variableUpdates.value.2.variableToConfigure');
        assert.equal(await page.locator(':focus').inputValue(), 'VendorEmail');
        await updateDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await updateDialog.waitFor({ state: 'hidden' });
        assert.equal(await editor.getByRole('textbox', { name: 'Step Name', exact: true }).inputValue(), 'Update Variable Value 1');
        // A second click on the same reference must navigate again.
        await location.getByRole('button').click();
        await updateDialog.waitFor();
        await assertFocusedField(page, 'data.variableUpdates.value.2.variableToConfigure');
        await updateDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await updateDialog.waitFor({ state: 'hidden' });

        const email = steps.filter({ has: page.getByRole('button', { name: 'Email 1 Read', exact: true }) });
        await revealReferences(email);
        await email.getByRole('button', { name: 'To [1]', exact: true }).click();
        await assertFocusedField(page, 'data.to.value.0.value.value');
        const chooser = page.getByRole('dialog');
        if (await chooser.count()) {
            await chooser.getByRole('button', { name: 'Cancel', exact: true }).click();
            await chooser.waitFor({ state: 'hidden' });
        }

        await revealReferences(steps.last());
        assert.match(await steps.last().locator('.variable-trace-field-link').textContent(), /Line 1, column 8/);
        await steps.last().locator('.variable-trace-field-link').click();
        const expression = page.getByRole('dialog', { name: 'Expression Builder', exact: true });
        await expression.waitFor().catch(async (error) => {
            await page.screenshot({ path: '/tmp/dsdebug-trace-expression-failure.png' });
            throw error;
        });
        await assertFocusedField(page, 'data.esignatureRecipients.value.0.value.recipient.value.code');
        const code = expression.getByRole('textbox', { name: 'Recipient C# expression', exact: true });
        assert.match(await code.inputValue(), /VendorEmail/);
        assert.equal(await code.evaluate((element) => element.selectionStart), 7);
        let infrastructureFailure = true;
        await page.route('**/api/clm/expression', (route) => route.fulfill({
            status: infrastructureFailure ? 502 : 200, contentType: 'application/json',
            body: JSON.stringify(infrastructureFailure
                ? { error: 'Run pnpm compiler:build; DSDEBUG_CLM_EXPRESSION_URL; dotnet ENOENT' }
                : { configured: true, success: false, output: 'CS1002: ; expected' }),
        }));
        await expression.getByRole('button', { name: 'Save', exact: true }).click();
        await expression.getByText('Expression validation is unavailable. Try again.', { exact: true }).waitFor();
        assert.doesNotMatch(await expression.innerText(), /pnpm|compiler:build|dotnet|ENOENT|DSDEBUG_CLM/);
        infrastructureFailure = false;
        await expression.getByRole('button', { name: 'Save', exact: true }).click();
        await expression.getByText('CS1002: ; expected', { exact: true }).waitFor();
        await expression.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expression.waitFor({ state: 'hidden' });
        const recipients = page.getByRole('dialog', { name: 'Add Recipients', exact: true });
        await recipients.getByRole('button', { name: 'Cancel', exact: true }).click();
        await recipients.waitFor({ state: 'hidden' });

        await selectVariable(panel, 'ConfigEForm');
        const decision = steps.filter({ has: page.getByRole('button', { name: 'Decision 1 Read', exact: true }) });
        await revealReferences(decision);
        await decision.locator('.variable-trace-field-link').click();
        const conditions = page.getByRole('dialog', { name: 'Configure Decisions', exact: true });
        await conditions.waitFor();
        await assertFocusedField(page, 'data.decisions.value.decisions.1.condition.conditions.0.leftOperand.value.value');
        assert.equal(await page.locator(':focus').inputValue(), 'ConfigEForm.Documents');
        await page.screenshot({ path: '/tmp/dsdebug-trace-navigation.png' });
        await conditions.getByRole('button', { name: 'Cancel', exact: true }).click();
        await conditions.waitFor({ state: 'hidden' });
        assert.deepEqual(await downloadJson(page), fixture, 'Navigation changed workflow values.');
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true, 'Navigation created undo history.');
    });
});

test('references outside the current settings expose their stored value without enabling an editor', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        page.setDefaultTimeout(10000);
        const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
        const types = JSON.parse(await fs.readFile(new URL('./fixtures/clm-variable-types.json', import.meta.url), 'utf8'));
        const iterator = structuredClone(types.types.Iterator.declaration);
        iterator.value.path = 'ConfigEForm.Documents.Document';
        const start = fixture.cells.find((cell) => cell.activityName === 'StartActivity');
        const index = start.definedVariables.value.length;
        start.definedVariables.value.push(iterator);
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, { name: 'iterator.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
        const editor = page.locator('[data-workflow-active="true"]');
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const panel = editor.getByRole('region', { name: 'Variable tracer' });
        await selectVariable(panel, 'ConfigEForm');
        const step = panel.locator('.variable-trace-step').filter({ has: page.getByRole('button', { name: `${start.name.value} Unknown`, exact: true }) });
        await revealReferences(step);
        await step.locator('.variable-trace-field-link').click();
        await assertFocusedField(page, `data.definedVariables.value.${index}.value.path`);
        const stored = editor.getByRole('region', { name: 'Step settings' }).locator('[data-trace-field] textarea');
        assert.equal(await stored.inputValue(), iterator.value.path);
        assert.equal(await stored.evaluate((element) => element.readOnly), true);
        assert.deepEqual(await downloadJson(page), fixture);
        assert.equal(await page.getByLabel('Undo workflow change', { exact: true }).isDisabled(), true);
    });
});
