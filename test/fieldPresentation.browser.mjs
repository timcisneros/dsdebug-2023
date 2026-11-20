import assert from 'node:assert/strict';
import test from 'node:test';
import capturedPanels from '../clm-hydrated-steps.capture.json' with { type: 'json' };
import starter from '../data/New Workflow.json' with { type: 'json' };
import visibility from './fixtures/clm-field-visibility.json' with { type: 'json' };
import { downloadJson, openWorkflowFiles, withDesigner } from './browserHarness.mjs';

test('step settings use captured groups and only clear dependent values after an edit', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        page.setDefaultTimeout(10000);
        const stale = visibility.cases.find(({ name }) => name === 'stale transformation cascade');
        const writeModel = capturedPanels.activities.WriteTextDocumentActivity.model;
        const approve = { ...capturedPanels.activities.ApproveDocumentsActivity.model, id: 'approve', position: { x: 170, y: 0 } };
        const staleWrite = { ...writeModel, ...stale.fields, id: 'stale-write', position: { x: 170, y: 130 } };
        const configuredWrite = {
            ...staleWrite,
            id: 'configured-write',
            position: { x: 170, y: 260 },
            textSourceType: { type: 'String', value: 'variable' },
        };
        delete configuredWrite.stepDescription;
        const workflow = { ...starter, cells: [...starter.cells, approve, staleWrite, configuredWrite] };
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, {
            name: 'panel-parity.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(workflow)),
        });
        const editor = page.locator('[data-workflow-active="true"]');
        const pane = editor.getByRole('region', { name: 'Step settings' });
        const select = (id) => editor.locator(`.react-flow__node[data-id="${id}"]`).click();
        const field = (name) => pane.locator(`[data-field-root][data-field-path="data.${name}.value"]`);

        await select(approve.id);
        const cancellation = pane.getByRole('region', { name: 'Workflow Step Cancellation' });
        assert.equal(await cancellation.getByRole('checkbox', { name: 'Enable Step Cancellation', exact: true }).isChecked(), false);
        await cancellation.getByRole('checkbox', { name: /Allow additional users or task groups/ }).waitFor();
        const headings = await pane.getByRole('heading').allTextContents();
        assert.ok(headings.includes('Output'));
        assert.ok(headings.indexOf('Workflow Step Cancellation') < headings.indexOf('Output'));

        await editor.getByRole('button', { name: 'Hide step settings' }).click();
        await select(staleWrite.id);
        await editor.getByRole('button', { name: 'Show step settings' }).click();
        await field('textSourceType').waitFor();
        assert.equal(await field('configurationType').count(), 0);
        assert.equal(await field('etlConfigXmlVariable').count(), 0);
        assert.deepEqual(await downloadJson(page), workflow);

        await editor.getByRole('button', { name: 'Hide step settings' }).click();
        await select(configuredWrite.id);
        await editor.getByRole('button', { name: 'Show step settings' }).click();
        await field('etlConfigXmlVariable').waitFor();
        await field('textSourceType').getByText('Text', { exact: true }).click();
        await field('etlConfigXmlVariable').waitFor({ state: 'detached' });
        await page.getByLabel('Changes not downloaded').waitFor();
        const exported = await downloadJson(page);
        const editedCell = exported.cells.find(({ id }) => id === configuredWrite.id);
        assert.equal(editedCell.textSourceType.value, 'text');
        for (const property of ['sourceXmlVariable', 'selectConfigurationDocument', 'configurationType', 'etlConfigXmlVariable']) {
            assert.ok(!Object.hasOwn(editedCell, property), property);
        }
        assert.ok(!Object.hasOwn(editedCell, 'stepDescription'), 'An unrelated display default was saved');
        assert.deepEqual(exported.cells.find(({ id }) => id === staleWrite.id), staleWrite);
    });
});
