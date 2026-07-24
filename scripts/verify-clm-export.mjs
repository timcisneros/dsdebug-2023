import { readFile } from 'node:fs/promises';

import { activityFieldManifest } from '../src/components/NodeSettingsPanel/InputData.js';
import { verifyWorkflowExport } from '../src/utils/importedFieldConfiguration.js';

const paths = process.argv.slice(2);

if (paths.length === 0) {
    console.error(
        'Usage: npm run verify:clm-export -- <workflow.json> [more.json]'
    );
    process.exitCode = 1;
} else {
    for (const path of paths) {
        try {
            const workflow = JSON.parse(await readFile(path, 'utf8'));
            const report = verifyWorkflowExport({
                workflow,
                activityFieldManifest,
            });
            console.log(JSON.stringify({ file: path, ...report }, null, 2));
        } catch (error) {
            console.error(
                JSON.stringify({
                    file: path,
                    error:
                        error instanceof Error
                            ? error.message
                            : 'Unable to verify workflow export.',
                })
            );
            process.exitCode = 1;
        }
    }
}
