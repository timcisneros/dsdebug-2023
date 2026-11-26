import assert from 'node:assert/strict';
import test from 'node:test';
import starter from '../data/New Workflow.json' with { type: 'json' };
import freshSteps from '../clm-fresh-steps.capture.json' with { type: 'json' };
import { downloadJson, openWorkflowFiles, withDesigner } from './browserHarness.mjs';

const field = (type, value) => ({ type, value });
const step = (id, title, activityName, y, fields) => ({
    ...freshSteps.activities[activityName],
    id, name: field('String', title),
    position: { x: 250, y }, size: { width: 100, height: 70 }, ...fields,
});
const withSteps = (title, steps) => {
    const workflow = structuredClone(starter);
    const start = workflow.cells.find((cell) => cell.activityName === 'StartActivity');
    start.workflowName.value = title;
    start.definedVariables.value.push(field('String', { name: 'Token', displayType: 'Text' }));
    workflow.cells.push(...steps);
    return workflow;
};
const parent = withSteps('Intake', [0, 160].map((y, index) =>
    step(`call-${index}`, `Run review ${index + 1}`, 'WorkflowActivity', y, {
        workflow: field('Definition', { name: 'Review', version: '7' }),
        variables: field('Variable', [field('String', 'Token')]),
        waitForChildWorkflow: field('Bool', true),
    })
));
const child = withSteps('Review', [
    step('review-output', 'Approved output', 'UpdateWorkflowOutputActivity', 160, {
        outputProperty: field('String', 'Approved'),
    }),
]);
const asFile = (name, data) => ({
    name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
});
const activeEditor = (page) => page.locator('[data-workflow-active="true"]');
const graphNode = (editor, id) => editor.locator(`.react-flow__node[data-id="${id}"]`);

test('linked exports open the selected file, return to the exact caller, and carry the variable trace', { timeout: 90000 }, async () => {
    await withDesigner(async ({ page, url }) => {
        page.setDefaultTimeout(12000);
        await page.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(page, [
            asFile('intake.json', parent),
            asFile('review-draft.json', withSteps('Review', [])),
            asFile('review-published.json', child),
        ]);
        const editor = activeEditor(page);
        const pane = editor.getByRole('region', { name: 'Step settings' });
        const back = page.getByRole('button', { name: 'Back to caller' });
        const openChild = pane.getByRole('button', { name: 'Open child workflow', exact: true });
        await graphNode(editor, 'call-1').click();
        assert.equal(await openChild.isDisabled(), true);
        await pane.getByRole('combobox', { name: 'Local child workflow' })
            .selectOption({ label: 'Review (review-published.json)' });
        await pane.getByText(/CLM version 7.*Version unverified/).waitFor();
        await openChild.click();
        await back.waitFor();
        assert.deepEqual(await downloadJson(page), child);
        await back.click();
        await graphNode(editor, 'call-1').and(editor.locator('.selected')).waitFor();
        assert.deepEqual(await downloadJson(page), parent);

        await editor.getByRole('tab', { name: 'Trace', exact: true }).click();
        const tracer = editor.getByRole('region', { name: 'Variable tracer' });
        await tracer.getByLabel('Find a variable').fill('Token');
        await tracer.locator('.variable-trace-choice[data-value="Token"]').click();
        await tracer.getByText('Sub-workflow references (1)', { exact: true }).click();
        await tracer.getByRole('button', { name: 'Trace Token in Review (review-published.json)' }).click();
        await editor.getByLabel('Active variable trace').getByText('Token', { exact: true }).waitFor();
        await tracer.getByText('Sub-workflow references (1)', { exact: true }).click();
        await tracer.getByRole('button', { name: 'Trace Token in Intake (intake.json)' }).waitFor();
        await back.click();
        await graphNode(editor, 'call-1').and(editor.locator('.selected')).waitFor();

        await pane.getByText('Workflow outputs', { exact: true }).click();
        await pane.getByRole('button', { name: 'Approved output', exact: true }).click();
        await graphNode(editor, 'review-output').and(editor.locator('.selected')).waitFor();
        assert.deepEqual(await downloadJson(page), child);
        await back.click();
        await graphNode(editor, 'call-0').click();
        await pane.getByRole('combobox', { name: 'Local child workflow' })
            .selectOption({ label: 'Review (review-published.json)' });
        await openChild.click();
        await page.locator('summary[aria-label="Show workflow callers"]').click();
        await page.getByRole('button', { name: 'Intake (intake.json) › Run review 2', exact: true }).click();
        await graphNode(editor, 'call-1').and(editor.locator('.selected')).waitFor();
        await pane.getByRole('textbox', { name: 'Child workflow version' }).fill('8');
        await pane.getByText(/CLM version 8/).waitFor();
        assert.equal(await openChild.isDisabled(), true);
        assert.equal((await downloadJson(page)).cells.find(({ id }) => id === 'call-1').workflow.value.version, '8');
    });
});

test('touch users can return from a child even with the sidebar open', { timeout: 60000 }, async () => {
    await withDesigner(async ({ page, url, errors }) => {
        const phone = await page.context().browser().newPage({
            viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
        });
        phone.on('pageerror', (error) => errors.push(error.message));
        phone.setDefaultTimeout(10000);
        await phone.goto(url, { waitUntil: 'networkidle' });
        await openWorkflowFiles(phone, [asFile('intake.json', parent), asFile('review.json', child)]);
        const editor = activeEditor(phone);
        await editor.getByRole('button', { name: 'Collapse sidebar' }).tap();
        await graphNode(editor, 'call-0').tap();
        await editor.getByRole('button', { name: 'Open child workflow', exact: true }).tap();
        const back = phone.getByRole('button', { name: 'Back to caller' });
        await back.tap();
        await graphNode(editor, 'call-0').and(editor.locator('.selected')).waitFor();
        assert.deepEqual(await downloadJson(phone), parent);
        assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        await phone.close();
    });
});
