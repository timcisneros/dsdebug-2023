import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createDesignerPresentationCapture,
    designerPresentationCaptureFormat,
    findDesignerPresentation,
    summarizeDesignerPresentationCapture,
} from '../src/utils/designerPresentationCapture.js';

const aiDataInsightsModel = {
    type: 'springcm.Step',
    activityName: 'ConfirmedActivityFromTenant',
    name: {
        type: 'String',
        value: 'Use AI Data Insights',
    },
    document: {
        type: 'Document',
        value: [],
    },
    result: {
        type: 'Variable',
        value: [],
    },
    attrs: {
        use: {
            'xlink:href': '/assets/confirmed.svg#Dark',
        },
    },
};

test('finds a designer presentation inside an encoded response wrapper', () => {
    const payload = {
        d: JSON.stringify({
            designerPresentation: {
                activities: {
                    ConfirmedActivityFromTenant: {
                        model: aiDataInsightsModel,
                        outputs: [{ name: 'Result' }],
                    },
                },
            },
        }),
    };

    const result = findDesignerPresentation(payload);

    assert.equal(result.path, '$.d.designerPresentation');
    assert.deepEqual(
        result.value.activities.ConfirmedActivityFromTenant.model,
        aiDataInsightsModel
    );
});

test('creates a minimal lossless capture and excludes response metadata', () => {
    const payload = {
        data: {
            accountId: 'tenant-metadata-must-not-be-copied',
            activities: {
                ConfirmedActivityFromTenant: {
                    model: aiDataInsightsModel,
                    outputs: {
                        Result: {
                            type: 'Variable',
                        },
                    },
                    internalTenantConfiguration: {
                        shouldNotBeCopied: true,
                    },
                },
            },
        },
    };

    const { capture, warnings, sensitiveIndicators } =
        createDesignerPresentationCapture(payload);

    assert.deepEqual(capture, {
        format: designerPresentationCaptureFormat.name,
        version: designerPresentationCaptureFormat.version,
        sourcePath: '$.data',
        activities: {
            ConfirmedActivityFromTenant: {
                model: aiDataInsightsModel,
                outputs: {
                    Result: {
                        type: 'Variable',
                    },
                },
            },
        },
    });
    assert.equal(
        JSON.stringify(capture).includes(
            'tenant-metadata-must-not-be-copied'
        ),
        false
    );
    assert.equal(
        JSON.stringify(capture).includes(
            'internalTenantConfiguration'
        ),
        false
    );
    assert.deepEqual(warnings, []);
    assert.deepEqual(sensitiveIndicators, []);
});

test('matches missing activities by confirmed display label without guessing activityName', () => {
    const { capture } = createDesignerPresentationCapture({
        activities: {
            ConfirmedActivityFromTenant: {
                model: aiDataInsightsModel,
                outputs: [],
            },
        },
    });

    const summary =
        summarizeDesignerPresentationCapture(capture);
    const match = summary.targetMatches.find(
        ({ displayName }) =>
            displayName === 'Use AI Data Insights'
    );

    assert.equal(summary.activityCount, 1);
    assert.equal(summary.matchedTargetCount, 1);
    assert.deepEqual(match.matches, [
        {
            activityName: 'ConfirmedActivityFromTenant',
            fields: [
                { property: 'document', schemaType: 'Document' },
                { property: 'name', schemaType: 'String' },
                { property: 'result', schemaType: 'Variable' },
            ],
            hasOutputs: true,
        },
    ]);
});

test('matches the canvas label used by sparse designer presentation models', () => {
    const { capture } = createDesignerPresentationCapture({
        activities: {
            UseNavigatorAIActivity: {
                model: {
                    activityName: 'UseNavigatorAIActivity',
                    type: 'springcm.Step',
                    attrs: {
                        text: {
                            text: 'Use AI Data Insights',
                        },
                    },
                },
                outputs: [],
            },
        },
    });

    const summary =
        summarizeDesignerPresentationCapture(capture);
    const match = summary.targetMatches.find(
        ({ displayName }) =>
            displayName === 'Use AI Data Insights'
    );

    assert.deepEqual(match.matches, [
        {
            activityName: 'UseNavigatorAIActivity',
            fields: [],
            hasOutputs: true,
        },
    ]);
});

test('reports credential-like paths without printing their values', () => {
    const { sensitiveIndicators } =
        createDesignerPresentationCapture({
            activities: {
                ConfirmedActivityFromTenant: {
                    model: {
                        ...aiDataInsightsModel,
                        accessToken: 'do-not-print-this-value',
                    },
                },
            },
        });

    assert.deepEqual(sensitiveIndicators, [
        {
            path: '$.activities.ConfirmedActivityFromTenant.model.accessToken',
            category: 'credential-like-key',
        },
    ]);
    assert.equal(
        JSON.stringify(sensitiveIndicators).includes(
            'do-not-print-this-value'
        ),
        false
    );
});

test('rejects payloads that do not contain modeled activities', () => {
    assert.throws(
        () =>
            createDesignerPresentationCapture({
                activities: {
                    MissingModel: {
                        outputs: [],
                    },
                },
            }),
        /No designer presentation/
    );
});
