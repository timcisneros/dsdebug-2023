import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

export const withDesigner = async (run) => {
    const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH ||
        (await Promise.all(['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome']
            .map(async (path) => await fs.access(path).then(() => path, () => null)))).find(Boolean);
    assert.ok(executablePath, 'Set CHROMIUM_EXECUTABLE_PATH to a local Chromium or Chrome executable.');
    const socket = net.createServer();
    await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
    const port = socket.address().port;
    await new Promise((resolve) => socket.close(resolve));
    const server = spawn(process.execPath, [
        fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url)),
        'start', '--hostname', '127.0.0.1', '--port', String(port),
    ], { cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'] });
    let serverOutput = '';
    server.stdout.on('data', (chunk) => { serverOutput += chunk; });
    server.stderr.on('data', (chunk) => { serverOutput += chunk; });
    let browser;
    try {
        const url = `http://127.0.0.1:${port}`;
        let ready = false;
        for (let attempt = 0; attempt < 80; attempt++) {
            if (server.exitCode !== null) throw new Error(`Test server exited: ${serverOutput}`);
            ready = await fetch(url).then((response) => response.ok, () => false);
            if (ready) break;
            await delay(250);
        }
        assert.ok(ready, `Build first with pnpm run build. Server output: ${serverOutput}`);
        browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await run({ page, errors, url });
        assert.deepEqual(errors, []);
    } finally {
        await browser?.close();
        if (server.exitCode === null) {
            const exited = new Promise((resolve) => server.once('exit', resolve));
            server.kill('SIGTERM');
            await exited;
        }
    }
};

export const downloadJson = async (page, trigger = page.getByLabel('Download JSON File', { exact: true })) => {
    const pending = page.waitForEvent('download');
    await trigger.click();
    return JSON.parse(await fs.readFile(await (await pending).path(), 'utf8'));
};

export const openWorkflowFiles = async (page, files) => {
    const previous = await page.locator('[data-workflow-active="true"]').getAttribute('id');
    await page.locator('#upload-input').setInputFiles(files);
    await page.waitForFunction((id) => {
        const active = document.querySelector('[data-workflow-active="true"]');
        return active && active.id !== id;
    }, previous);
};
