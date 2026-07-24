import { activityFieldManifest } from '../src/components/NodeSettingsPanel/InputData.js';
import capture from '../src/clm-editor-contracts.capture.json' with { type: 'json' };

const manifest = new Map(
    Object.entries(activityFieldManifest).map(
        ([activityName, fields]) => [
            activityName,
            new Map(
                fields.map((field) => [
                    field.path
                        .replace(/^data\./, '')
                        .split('.')[0],
                    field,
                ])
            ),
        ]
    )
);
const missing = [];
const mismatches = [];
const serializationVariants = [];
let propertyCount = 0;
let modalPropertyCount = 0;
let conditionalPropertyCount = 0;
let richTextPropertyCount = 0;

for (const [activityName, activity] of Object.entries(
    capture.activities
)) {
    for (const [property, contract] of Object.entries(
        activity.props
    )) {
        propertyCount += 1;
        if (contract.modal) modalPropertyCount += 1;
        if (contract.when) conditionalPropertyCount += 1;
        if (contract.type === 'springcm-redactor') {
            richTextPropertyCount += 1;
        }
        const field = manifest.get(activityName)?.get(property);
        if (!field) {
            missing.push({ activityName, property });
            continue;
        }
        if (field.config.officialControlType !== contract.type) {
            mismatches.push({
                activityName,
                property,
                expectedControlType: contract.type,
                actualControlType:
                    field.config.officialControlType,
            });
        }
        if (
            field.config.schemaType !==
            (contract.valueType || 'String')
        ) {
            serializationVariants.push({
                activityName,
                property,
                contractSchemaType:
                    contract.valueType || 'String',
                preservedSchemaType: field.config.schemaType,
                reason:
                    'Fresh-drag/imported serialization takes precedence over presentation metadata.',
            });
        }
        if (
            contract.type === 'springcm-redactor' &&
            field.config.type !== 'RichText'
        ) {
            mismatches.push({
                activityName,
                property,
                expectedInputType: 'RichText',
                actualInputType: field.config.type,
            });
        }
    }
}

console.log(
    JSON.stringify(
        {
            format: 'dsdebug.clm-editor-contract-parity',
            version: 1,
            activityCount: Object.keys(capture.activities).length,
            propertyCount,
            modalPropertyCount,
            conditionalPropertyCount,
            richTextPropertyCount,
            missing,
            mismatches,
            serializationVariants,
            complete:
                missing.length === 0 &&
                mismatches.length === 0,
        },
        null,
        2
    )
);
if (missing.length > 0 || mismatches.length > 0) {
    process.exitCode = 1;
}
