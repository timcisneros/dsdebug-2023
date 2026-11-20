import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { withDesigner, downloadJson, openWorkflowFiles } from './browserHarness.mjs';

const asFile = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const title = (data) => data.cells.find((cell) => cell.activityName === 'StartActivity').workflowName.value;

test('workflow tabs isolate edits, history, traces, canvas state, and exports in one compact header', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const source = JSON.parse(await fs.readFile(new URL('../data/data.json', import.meta.url), 'utf8'));
        const parent = structuredClone(source), child = structuredClone(source);
        parent.cells.find((cell) => cell.activityName === 'StartActivity').workflowName.value = 'Parent workflow';
        child.cells.find((cell) => cell.activityName === 'StartActivity').workflowName.value = 'Child workflow';
        await page.goto(url, { waitUntil: 'networkidle' });
        const header = page.getByRole('banner', { name: 'Workflow designer' });
        const tabs = page.getByRole('tablist', { name: 'Open workflows' });
        const editor = page.locator('[data-workflow-active="true"]');
        await openWorkflowFiles(page, [asFile('parent.json', parent), asFile('child.json', child)]);
        assert.equal(await tabs.getByRole('tab').count(), 2);
        assert.equal(await tabs.getByRole('tab', { selected: true }).textContent(), 'Parent workflow');
        assert.equal((await header.boundingBox()).height, 48);
        for (const tab of await tabs.getByRole('tab').all()) {
            const bounds = await tab.boundingBox();
            assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 48, 'Tabs added an extra header row.');
        }

        await tabs.getByRole('tab', { name: 'Parent workflow', exact: true }).dblclick();
        await header.getByLabel('Rename workflow', { exact: true }).fill('Parent edited');
        await header.getByLabel('Rename workflow', { exact: true }).press('Enter');
        await tabs.getByRole('tab', { name: /Parent edited/ }).waitFor();
        assert.equal(await tabs.getByLabel('Changes not downloaded').count(), 1);
        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const trace = editor.getByRole('region', { name: 'Variable tracer' });
        await trace.getByLabel('Find a variable').fill('VendorEmail');
        await trace.locator('.variable-trace-choice').click();
        await trace.getByLabel('Reference type').selectOption('read');
        await trace.locator('.variable-trace-step-title').first().click();
        const selectedId = await editor.locator('.react-flow__node.selected').getAttribute('data-id');
        const command = editor.getByPlaceholder("type 'help' for commands");
        await command.fill('canvas zoom 0.7');
        await command.press('Enter');
        await page.waitForFunction(() => document.querySelector('[data-workflow-active="true"] .react-flow__viewport')?.style.transform.includes('scale(0.7)'));
        const parentViewport = await editor.locator('.react-flow__viewport').getAttribute('style');

        await trace.getByLabel('Find a variable').click();
        await trace.getByLabel('Find a variable').fill('VendorName');
        await trace.getByRole('dialog', { name: 'Choose variable' }).waitFor();

        await tabs.getByRole('tab', { name: 'Child workflow', exact: true }).click();
        assert.equal(await editor.count(), 1, 'Only the selected workflow may retain the active marker.');
        assert.equal(await page.getByRole('dialog', { name: 'Choose variable' }).count(), 0, 'An inactive workflow left its selector visible.');
        assert.equal(await header.getByLabel('Undo workflow change').isDisabled(), true);
        assert.equal(await editor.getByLabel('Active variable trace').count(), 0);
        assert.equal(await editor.locator('.react-flow__node.selected').count(), 0);
        assert.deepEqual(await downloadJson(page), child);
        await command.fill(`node delete ${selectedId}`);
        await command.press('Enter');
        await page.waitForFunction(() => !document.querySelector('[data-workflow-active="true"] .react-flow__node.selected'));
        await header.getByLabel('Undo workflow change').waitFor({ state: 'visible' });
        assert.equal(await header.getByLabel('Undo workflow change').isEnabled(), true);
        await tabs.getByRole('tab', { name: /Child workflow/ }).focus();
        await page.keyboard.press('Control+z');
        assert.deepEqual(await downloadJson(page), child, 'Keyboard undo affected the wrong workflow.');
        assert.equal(await header.getByLabel('Redo workflow change').isEnabled(), true);

        await tabs.getByRole('tab', { name: /Parent edited/ }).click();
        await trace.getByLabel('Reference type').waitFor();
        const flowIds = await page.locator('.react-flow').evaluateAll((elements) => elements.map((element) => element.id));
        assert.equal(new Set(flowIds).size, flowIds.length, 'Separate canvases share SVG/accessibility identifiers.');
        assert.equal(await trace.getByLabel('Reference type').inputValue(), 'read');
        assert.equal(await trace.getByRole('dialog', { name: 'Choose variable' }).count(), 0, 'A closed selector remained accessible after switching workflows.');
        assert.equal(await trace.getByRole('heading', { name: 'Tracing VendorEmail', exact: true }).count(), 0);
        assert.equal(await trace.getByLabel('Find a variable').inputValue(), 'VendorEmail');
        assert.equal(await editor.locator('.react-flow__node.selected').getAttribute('data-id'), selectedId);
        await page.waitForFunction((style) => document.querySelector('[data-workflow-active="true"] .react-flow__viewport')?.getAttribute('style') === style, parentViewport);
        const parentExpected = structuredClone(parent);
        parentExpected.cells.find((cell) => cell.activityName === 'StartActivity').workflowName.value = 'Parent edited';
        assert.deepEqual(await downloadJson(page), parentExpected, 'Child editing changed the parent.');
        assert.equal(await tabs.getByLabel('Changes not downloaded').count(), 0);
        await header.getByLabel('Undo workflow change').click();
        await tabs.getByRole('tab', { name: /Parent workflow/ }).waitFor();
        assert.equal(await tabs.getByLabel('Changes not downloaded').count(), 1, 'Undo should compare against the last download.');
        await header.getByLabel('Redo workflow change').click();
        assert.equal(await tabs.getByLabel('Changes not downloaded').count(), 0);
        await tabs.getByRole('tab', { name: 'Child workflow', exact: true }).click();
        assert.equal(await header.getByLabel('Redo workflow change').isEnabled(), true, 'Parent undo erased child redo.');

        // Switching by keyboard does not trigger graph deletion behind the header.
        await tabs.getByRole('tab', { name: 'Child workflow', exact: true }).focus();
        await page.keyboard.press('ArrowLeft');
        assert.equal(await tabs.getByRole('tab', { selected: true }).textContent(), 'Parent edited');
        await page.keyboard.press('End');
        assert.equal(await tabs.getByRole('tab', { selected: true }).textContent(), 'Child workflow');
        await tabs.getByRole('tab', { name: 'Parent edited', exact: true }).click();
        const stepName = editor.getByRole('textbox', { name: 'Step Name', exact: true });
        await stepName.fill('Parent step edited');
        // Switch immediately, before the settings pane's debounce expires.
        await tabs.getByRole('tab', { name: 'Child workflow', exact: true }).click();
        assert.deepEqual(await downloadJson(page), child, 'Pending parent field edits leaked into the child.');
        await tabs.getByRole('tab', { name: /Parent edited/ }).click();
        assert.equal(await stepName.inputValue(), 'Parent step edited');
        const pendingEditExport = await downloadJson(page);
        assert.equal(pendingEditExport.cells.find((cell) => cell.id === selectedId).name.value, 'Parent step edited');
        await tabs.getByRole('tab', { name: 'Child workflow', exact: true }).click();
        await page.screenshot({ path: '/tmp/dsdebug-workspace-desktop.png' });
        await page.setViewportSize({ width: 640, height: 800 });
        assert.equal((await header.boundingBox()).height, 48);
        assert.equal(await header.getByLabel('Download JSON File').isVisible(), true);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        await page.screenshot({ path: '/tmp/dsdebug-workspace-compact.png' });
    });
});

test('tab lifecycle handles duplicate files, partial import failures, dirty closes, and the last tab', { timeout: 120000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        const data = JSON.parse(await fs.readFile(new URL('../data/New Workflow.json', import.meta.url), 'utf8'));
        data.cells.find((cell) => cell.activityName === 'StartActivity').workflowName.value = 'Duplicate';
        await page.goto(url, { waitUntil: 'networkidle' });
        const tabs = page.getByRole('tablist', { name: 'Open workflows' });
        const header = page.getByRole('banner', { name: 'Workflow designer' });
        await openWorkflowFiles(page, [
            asFile('same.json', data),
            { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('bad JSON') },
            asFile('same-again.json', data),
        ]);
        assert.equal(await tabs.getByRole('tab').count(), 2);
        await page.getByRole('alert').filter({ hasText: 'bad.json' }).waitFor();
        await header.getByLabel('Dismiss file error').click();
        await openWorkflowFiles(page, asFile('same.json', data));
        assert.equal(await tabs.getByRole('tab').count(), 3);
        assert.deepEqual(await downloadJson(page), data);
        await header.getByLabel('New workflow', { exact: true }).click();
        await tabs.getByRole('tab', { name: 'New Workflow', exact: true }).waitFor();
        assert.equal(await tabs.getByRole('tab').count(), 4);
        await tabs.getByRole('tab', { name: 'New Workflow', exact: true }).press('F2');
        await header.getByLabel('Rename workflow', { exact: true }).fill('Keep my changes');
        await header.getByLabel('Rename workflow', { exact: true }).press('Enter');
        await tabs.getByRole('tab', { name: /Keep my changes/ }).waitFor();
        page.once('dialog', (dialog) => dialog.dismiss());
        await header.getByLabel('Close Keep my changes', { exact: true }).click();
        assert.equal(await tabs.getByRole('tab').count(), 4);
        page.once('dialog', (dialog) => dialog.accept());
        await header.getByLabel('Close Keep my changes', { exact: true }).click();
        assert.equal(await tabs.getByRole('tab').count(), 3);
        for (let i = 0; i < 3; i++) await header.getByLabel('Close Duplicate', { exact: true }).first().click();
        assert.equal(await tabs.getByRole('tab').count(), 1);
        assert.equal(await tabs.getByRole('tab', { selected: true }).textContent(), 'New Workflow');
        assert.equal(title(await downloadJson(page)), 'New Workflow');
        assert.equal(await header.getByLabel('Undo workflow change').isDisabled(), true);
    });
});
