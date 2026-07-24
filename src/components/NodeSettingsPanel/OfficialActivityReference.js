const BUNDLE_ID = 'yks1643320936212';
const SUPPORT_BASE =
    'https://support.docusign.com/s/document-item?language=en_US';
const DSU_AI_DATA_INSIGHTS_URL =
    'https://dsucustomers.docusign.com/video-playlist-docusign-clm-workflows/2390802';

export const officialActivityReferenceSources = {
    automated: {
        title: 'Automated Document Management Workflow Steps in Docusign CLM',
        topicId: 'hpj1576610096401',
    },
    human: {
        title: 'Human Workflow Steps in Docusign CLM',
        topicId: 'qkt1576610095922',
    },
    engine: {
        title: 'Engine Workflow Steps in Docusign CLM',
        topicId: 'rlu1684355100562',
    },
    integration: {
        title: 'Integration Workflow Steps in Docusign CLM',
        topicId: 'man1576610096178',
    },
    scheduling: {
        title: 'Scheduling and Communication Workflow Steps in Docusign CLM',
        topicId: 'gkp1576610095755',
    },
};

const sourceUrl = (topicId) =>
    `${SUPPORT_BASE}&bundleId=${BUNDLE_ID}&topicId=${topicId}.html&_LANG=enus`;

const documentedFields = {
    automated: {
        AppendTextDocumentActivity: ['sourceXmlVariable'],
        CompareDocumentVersionsActivity: [
            'resultDocumentNameProperty',
            'resultDocumentFolderProperty',
        ],
        CompareDocumentsActivity: [
            'resultDocumentNameProperty',
            'resultDocumentFolderProperty',
        ],
        CopyMoveDocumentActivity: [
            'includeAttributes',
            'includeComments',
        ],
        DocLauncherActivity: ['dataSource'],
        FindEOSParentFolderActivity: ['folder'],
        MergeTrackedContentActivity: [
            'resultDocumentNameProperty',
            'resultDocumentFolderProperty',
        ],
        SendForExternalReviewNewActivity: ['watchers'],
        SendForSignatureActivity: ['esignatureDocuments'],
        SplitDocumentActivity: ['splitXml'],
        UpdateSecurityActivity: ['securityVariable'],
        UseNavigatorAIActivity: ['document', 'outputXml'],
        WatermarkDocumentActivity: ['watermarkImageDocument'],
        WaitForSignatureActivity: ['envelopeId'],
        WriteTextDocumentActivity: ['sourceXml'],
    },
    human: {
        ApproveDocumentsActivity: [
            'compareType',
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        ChoiceActivity: [
            'compareType',
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        ChooseDocumentsActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
            'compareType',
        ],
        ChooseUsersActivity: [
            'compareType',
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        DataReconciliationActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
        ],
        DataReviewActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
        ],
        EditDocumentsActivity: [
            'compareType',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        EditFormActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        FillFormActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        FullPageEditFormActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        FullPageFillFormActivity: [
            'assignedWorkerPools',
            'assignedWorkerPoolUsers',
            'customActionButtonLabel',
            'customActionButtonURL',
            'customActionButtonMode',
        ],
        ReviewAndSendForExternalReviewActivity: [
            'assignedUsers',
            'watchers',
        ],
        ReviewAndSendForSignatureActivity: ['esignatureDocuments'],
    },
    engine: {
        ConvertJsonToXmlActivity: ['xmlToJsonDocument'],
        StartActivity: ['notifiers'],
        UpdateXMLVariableFromCSVActivity: [
            'configurationType',
            'etlConfigDocument',
            'etlConfigXmlVariable',
        ],
    },
    integration: {
        ExcelEtlActivity: ['etlConfigXmlVariable'],
        SalesforceEtlActivity: [
            'configXmlVariable',
            'docLauncherForm',
        ],
    },
};

const officialFieldBehaviorEvidence = new Map();

for (const [sourceKey, activities] of Object.entries(
    documentedFields
)) {
    const source = officialActivityReferenceSources[sourceKey];
    for (const [activityName, properties] of Object.entries(
        activities
    )) {
        for (const property of properties) {
            officialFieldBehaviorEvidence.set(
                `${activityName}.${property}`,
                {
                    source: 'official-activity-reference',
                    title: source.title,
                    bundleId: BUNDLE_ID,
                    topicId: source.topicId,
                    url: sourceUrl(source.topicId),
                    verified: true,
                    scope: 'editor-behavior',
                }
            );
        }
    }
}

for (const property of ['document', 'outputXml']) {
    officialFieldBehaviorEvidence.set(
        `UseNavigatorAIActivity.${property}`,
        {
            source: 'official-docusign-university',
            title: 'Docusign CLM: Extract Values Using AI Data Insights',
            url: DSU_AI_DATA_INSIGHTS_URL,
            verified: true,
            scope: 'editor-behavior',
        }
    );
}

export const getOfficialFieldBehaviorEvidence = (
    activityName,
    property
) =>
    officialFieldBehaviorEvidence.get(
        `${activityName}.${property}`
    ) || null;

export const officialFieldBehaviorEvidenceCount =
    officialFieldBehaviorEvidence.size;

const documentedActivity = (displayName, sourceKey, fields) => {
    const source = officialActivityReferenceSources[sourceKey];
    return {
        displayName,
        fields,
        source: {
            title: source.title,
            bundleId: BUNDLE_ID,
            topicId: source.topicId,
            url: sourceUrl(source.topicId),
        },
    };
};

// These activities are present in the current official activity reference but
// are not represented by the repository's fresh-drag activity definitions.
// Their display labels and documented editor fields are safe to audit here,
// but their activityName values and serialized wrappers must come from an
// actual CLM export rather than being inferred from the labels.
export const officialUnmodeledActivities = [
    documentedActivity('Add Party', 'automated', [
        'Step Name',
        'Step Description',
        'Party Name',
        'External ID',
        'Business Type',
        'Business Contact Name',
        'Business Phone Number',
        'Output',
    ]),
    documentedActivity('Agreement Analysis', 'automated', [
        'Step Name',
        'Step Description',
        'Display Name',
        'Document',
        'Document Owner',
        'Scorecard Name',
        'Output',
    ]),
    documentedActivity('Agreement Insights', 'automated', [
        'Step Name',
        'Step Description',
        'Display Name',
        'Document',
        'Document Owner',
        'Send all of the Document Attributes',
        'Select Attributes',
        'Output',
    ]),
    documentedActivity('Edit Party', 'automated', [
        'Step Name',
        'Step Description',
        'DocuSign Party ID',
        'Party Name',
        'External ID',
        'Business Type',
        'Business Contact Name',
        'Business Phone Number',
    ]),
    documentedActivity('Find Party', 'automated', [
        'Step Name',
        'Step Description',
        'Party Name',
        'External ID',
        'Business Type',
        'Business Contact Name',
        'Business Phone Number',
        'Output',
    ]),
    documentedActivity(
        'Sync Documents with External System',
        'automated',
        [
            'Step Name',
            'Step Description',
            'Operation Type',
            'Connection',
            'Source file',
            'Record Id',
            'Document Name',
            'Folder Path',
            'Output',
        ]
    ),
    documentedActivity('Use DocuSign AI', 'automated', [
        'Step Name',
        'Step Description',
        'Document',
        'Mapping',
        'Output',
    ]),
    documentedActivity('Update Obligation Values', 'automated', [
        'Step Name',
        'Step Description',
        'Document',
        'Obligation ID',
        'Document Obligation(s)',
        'Obligation Field',
        'New Variable Value',
    ]),
    documentedActivity('Use Obligation Data', 'automated', [
        'Step Name',
        'Step Description',
        'Document',
        'Output',
    ]),
    documentedActivity('Maestro Workflow', 'integration', [
        'Step Name',
        'Step Description',
        'Maestro Workflows',
        'Payload',
        'Output: Maestro Instance ID',
    ]),
];
