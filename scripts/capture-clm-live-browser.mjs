import { writeFile } from 'node:fs/promises';

import {
    createDesignerPresentationCapture,
    summarizeDesignerPresentationCapture,
} from '../src/utils/designerPresentationCapture.js';

const DEFAULT_DEBUG_URL = 'http://127.0.0.1:9223';
const DEFAULT_OUTPUT_PATH =
    'getDesignerPresentation.capture.json';
const CATALOG_REQUEST_PATTERN = 'getdesignerpresentation';

const argumentsList = process.argv.slice(2);
const getArgument = (name, fallback) => {
    const index = argumentsList.indexOf(name);
    return index >= 0 ? argumentsList[index + 1] : fallback;
};

const debugUrl = getArgument('--debug-url', DEFAULT_DEBUG_URL);
const outputPath = getArgument('--output', DEFAULT_OUTPUT_PATH);
const targetUrl = getArgument('--target-url', '');
const targetId = getArgument('--target-id', '');

if (!debugUrl || !outputPath) {
    console.error(
        'Usage: node scripts/capture-clm-live-browser.mjs [--debug-url http://127.0.0.1:9223] [--output capture.json] [--target-url partial-url] [--target-id page-id]'
    );
    process.exitCode = 1;
} else {
    let nextCommandId = 1;
    const pendingCommands = new Map();
    const matchingRequests = new Map();
    let finished = false;

    const getPageTarget = async () => {
        const response = await fetch(`${debugUrl}/json/list`);
        if (!response.ok) {
            throw new Error(
                `Browser debugging endpoint returned ${response.status}.`
            );
        }
        const targets = await response.json();
        return targets.find(
            (target) =>
                target.type === 'page' &&
                typeof target.webSocketDebuggerUrl === 'string' &&
                !target.url.startsWith('devtools://') &&
                (!targetId || target.id === targetId) &&
                (!targetUrl || target.url.includes(targetUrl))
        );
    };

    const waitForPageTarget = async () => {
        for (;;) {
            try {
                const target = await getPageTarget();
                if (target) return target;
            } catch {
                // The interactive browser may still be starting.
            }
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    };

    const target = await waitForPageTarget();
    const socket = new WebSocket(target.webSocketDebuggerUrl);

    const sendCommand = (method, params = {}) =>
        new Promise((resolve, reject) => {
            const id = nextCommandId++;
            pendingCommands.set(id, { resolve, reject });
            socket.send(JSON.stringify({ id, method, params }));
        });

    const finishWithCapture = async (body, requestUrl) => {
        if (finished) return;
        const decodedBody = body.base64Encoded
            ? Buffer.from(body.body, 'base64').toString('utf8')
            : body.body;
        const payload = JSON.parse(decodedBody);
        const {
            capture,
            warnings,
            sensitiveIndicators,
        } = createDesignerPresentationCapture(payload);

        if (sensitiveIndicators.length > 0) {
            throw new Error(
                `Capture blocked because retained models contain sensitive indicators at: ${sensitiveIndicators
                    .map(({ path }) => path)
                    .join(', ')}`
            );
        }

        await writeFile(
            outputPath,
            `${JSON.stringify(capture, null, 2)}\n`,
            {
                encoding: 'utf8',
                flag: 'wx',
            }
        );
        finished = true;
        const summary =
            summarizeDesignerPresentationCapture(capture);
        console.log(
            JSON.stringify(
                {
                    requestUrl,
                    outputFile: outputPath,
                    activityCount: summary.activityCount,
                    matchedTargetCount:
                        summary.matchedTargetCount,
                    unmatchedTargets: summary.unmatchedTargets,
                    warnings,
                },
                null,
                2
            )
        );
        socket.close();
    };

    socket.addEventListener('open', async () => {
        try {
            await sendCommand('Network.enable');
            console.error(
                `Listening for ${CATALOG_REQUEST_PATTERN} in ${target.url}`
            );
        } catch (error) {
            console.error(error.message);
            process.exitCode = 1;
            socket.close();
        }
    });

    socket.addEventListener('message', async ({ data }) => {
        const message = JSON.parse(data);
        if (message.id) {
            const pending = pendingCommands.get(message.id);
            if (!pending) return;
            pendingCommands.delete(message.id);
            if (message.error) {
                pending.reject(
                    new Error(message.error.message)
                );
            } else {
                pending.resolve(message.result);
            }
            return;
        }

        if (
            message.method === 'Network.responseReceived' &&
            message.params.response.url
                .toLowerCase()
                .includes(CATALOG_REQUEST_PATTERN)
        ) {
            matchingRequests.set(message.params.requestId, {
                url: message.params.response.url,
                status: message.params.response.status,
            });
            console.error(
                `Matched catalog response: ${message.params.response.status} ${message.params.response.url}`
            );
            return;
        }

        if (message.method !== 'Network.loadingFinished') return;
        const match = matchingRequests.get(
            message.params.requestId
        );
        if (!match || finished) return;

        try {
            if (match.status < 200 || match.status >= 300) {
                throw new Error(
                    `Catalog request returned HTTP ${match.status}.`
                );
            }
            const body = await sendCommand(
                'Network.getResponseBody',
                {
                    requestId: message.params.requestId,
                }
            );
            await finishWithCapture(body, match.url);
        } catch (error) {
            console.error(
                `Unable to capture catalog response: ${error.message}`
            );
            process.exitCode = 1;
            socket.close();
        }
    });

    socket.addEventListener('error', () => {
        console.error(
            `Unable to connect to the browser debugging endpoint at ${debugUrl}.`
        );
        process.exitCode = 1;
    });
}
