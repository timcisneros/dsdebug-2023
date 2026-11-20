import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { withDesigner, downloadJson, openWorkflowFiles } from './browserHarness.mjs';

test('all CLM types support explicit secret flags through editing, type changes, and reload', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/clm-variable-types.json', import.meta.url), 'utf8'));
        const workflow = JSON.parse(await fs.readFile(new URL('../data/New Workflow.json', import.meta.url), 'utf8'));
        const start = workflow.cells.find((cell) => cell.activityName === 'StartActivity');
        start.definedVariables.value.push(...fixture.creatableTypes.map((type) => {
            const variable = structuredClone(fixture.types[type].declaration);
            Object.assign(variable.value, { name: `Flag${type}`, displayName: `Flag${type}`, isSecret: false });
            if (type === 'Iterator') variable.value.path = 'FlagDocument.Documents.Document';
            return variable;
        }));
        const bound = structuredClone(fixture.types.Iterator.declaration);
        Object.assign(bound.value, { name: 'BoundIterator', displayName: 'BoundIterator', path: 'FlagDocument.Documents.Document', isSecret: false });
        start.definedVariables.value.push(bound);
        const asFile = (data) => ({ name: 'variable-flags.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
        const flags = (data) => data.cells.find((cell) => cell.activityName === 'StartActivity')
            .definedVariables.value.filter((variable) => variable.value.name.startsWith('Flag'));
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, asFile(workflow));
        const editor = page.locator('[data-workflow-active="true"]');
        const edit = async (name) => {
            await editor.getByRole('tab', { name: 'Variables', exact: true }).click();
            await editor.getByLabel(`Options for ${name}`, { exact: true }).click();
            await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
            await editor.getByLabel('Do not display variable value', { exact: true }).waitFor({ state: 'attached' });
        };
        const secret = editor.getByLabel('Do not display variable value', { exact: true });
        const save = async () => {
            await editor.getByRole('button', { name: 'Save', exact: true }).click();
            await secret.waitFor({ state: 'detached' });
        };

        for (const type of fixture.creatableTypes) {
            await edit(`Flag${type}`);
            assert.equal(await secret.isEnabled(), true, type);
            assert.equal(await secret.isChecked(), false, type);
            await editor.getByText('Do not display variable value', { exact: true }).click();
            await save();
        }
        const saved = await downloadJson(page);
        assert.ok(flags(saved).every((variable) => variable.value.isSecret === true));
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const tracer = editor.getByRole('region', { name: 'Variable tracer' });
        for (const [name, hidden] of [['FlagDocument', true], ['BoundIterator', false]]) {
            await tracer.getByLabel('Find a variable').click();
            await tracer.getByLabel('Find a variable').fill(name);
            await tracer.locator('.variable-trace-choice').click();
            assert.equal((await tracer.locator('.variable-trace-type').allTextContents()).join(' ').includes('Secret'), hidden);
        }
        await openWorkflowFiles(page, asFile(saved));

        // Editing unrelated metadata must preserve imported flags for every type.
        for (const type of fixture.creatableTypes) {
            await edit(`Flag${type}`);
            assert.equal(await secret.isChecked(), true, type);
            await editor.getByRole('textbox', { name: 'Description', exact: true }).fill('Edited description');
            await save();
        }
        assert.ok(flags(await downloadJson(page)).every((variable) => variable.value.isSecret === true));

        // Each type conversion uses the variable factory, rather than the same-type save path.
        for (const type of fixture.creatableTypes) {
            await edit('FlagText');
            await editor.getByRole('combobox', { name: 'Type', exact: true }).selectOption(type);
            assert.equal(await secret.isChecked(), true, type);
            await save();
            const converted = flags(await downloadJson(page)).find((variable) => variable.value.name === 'FlagText');
            assert.equal(converted.value.displayType, type);
            assert.equal(converted.value.isSecret, true, type);
        }
        await edit('FlagText');
        await editor.getByText('Do not display variable value', { exact: true }).click();
        await save();
        assert.equal(flags(await downloadJson(page)).find((variable) => variable.value.name === 'FlagText').value.isSecret, false);
        await page.getByLabel('Undo workflow change', { exact: true }).click();
        assert.equal(flags(await downloadJson(page)).find((variable) => variable.value.name === 'FlagText').value.isSecret, true);
    });
});
