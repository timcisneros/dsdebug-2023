import { readFile, readdir } from 'node:fs/promises';

import { activityFieldManifest } from '../src/components/NodeSettingsPanel/InputData.js';
import { officialUnmodeledActivities } from '../src/components/NodeSettingsPanel/OfficialActivityReference.js';
import { stepDataMapping } from '../src/components/SidePanel/Steps/StepData.js';
import { templateDataMapping } from '../src/components/SidePanel/Steps/templateData.js';
import { createFieldParityReport } from '../src/utils/importedFieldConfiguration.js';

const dataDirectory = new URL('../data/', import.meta.url);
const workflowExports = await Promise.all(
    (await readdir(dataDirectory))
        .filter((name) => name.endsWith('.json'))
        .map(async (name) =>
            JSON.parse(
                await readFile(new URL(name, dataDirectory), 'utf8')
            )
        )
);

const report = createFieldParityReport({
    activityFieldManifest,
    stepDataMapping,
    templateDataMapping,
    workflowExports,
    officialUnmodeledActivities,
});

console.log(JSON.stringify(report, null, 2));
