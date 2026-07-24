const chooserFields = {
    StartActivity: { notifiers: 'participant' },
    AddWatchedDocumentsActivity: { documents: 'document', users: 'participant' },
    AppendTextDocumentActivity: { targetDocument: 'document' },
    ApproveDocumentsActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant' },
    CancelElectronicSignatureActivity: { documents: 'document' },
    CheckInDocumentActivity: { checkedOutDocument: 'document', revisionDocument: 'document', users: 'participant' },
    CheckOutDocumentActivity: { documents: 'document', users: 'participant' },
    CheckOutDocumentCancelActivity: { documents: 'document', users: 'participant' },
    ChoiceActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant' },
    ChooseDocumentsActivity: { assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', documents: 'document', inputdocuments: 'document', folders: 'folder', notificationFromAddress: 'participant' },
    ChooseUsersActivity: { assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', documents: 'document', limittogroups: 'group', notificationFromAddress: 'participant' },
    MergePdfDocumentActivity: { sourceDocument: 'document', targetFolder: 'folder' },
    CompareDocumentVersionsActivity: { revisedDocumentProperty: 'document', resultDocumentFolderProperty: 'folder' },
    CompareDocumentsActivity: { originalDocumentProperty: 'document', revisedDocumentProperty: 'document', resultDocumentFolderProperty: 'folder' },
    CompareTrackedContentActivity: { sourceDocument: 'document' },
    ConvertJsonToXmlActivity: { xmlToJsonDocument: 'document' },
    CopyMoveDocumentActivity: { sourceDocument: 'document', targetFolder: 'folder' },
    CopyFolderActivity: { sourceFolder: 'folder', parentFolder: 'folder' },
    CreateFolderActivity: { parentFolder: 'folder', limitedAttributeGroups: 'metadataGroup' },
    CreateLinkActivity: { parentFolder: 'folder' },
    UpdateXMLVariableFromCSVActivity: { sourceDocument: 'document', etlConfigDocument: 'document' },
    CreateDocumentActivity: { assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', trackingDocuments: 'document', notificationFromAddress: 'participant' },
    DataReconciliationActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', recipients: 'participant' },
    DeleteDocumentReminderActivity: { documents: 'document' },
    EditDocumentsActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant' },
    EditFormActivity: { formdocument: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant', documents: 'document' },
    SendEmailActivity: { from: 'participant', to: 'participant' },
    EmailDocumentActivity: { documents: 'document', fromDisplayName: 'participant', to: 'participant', replyTo: 'participant' },
    EvaluateDocumentText: { documents: 'document' },
    ExcelEtlActivity: { sourceDocument: 'document', etlConfigDocument: 'document' },
    ExtractPdfFieldsActivity: { sourceDocument: 'document' },
    FaxDocumentActivity: { documents: 'document', to: 'participant' },
    FaxDocumentAndWaitActivity: { documents: 'document', to: 'participant' },
    FillFormActivity: { formId: 'form', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant', documents: 'document' },
    GetDocumentAttachmentsActivity: { documents: 'document' },
    FindDocumentActivity: { documents: 'document' },
    FindDocumentsByFolderActivity: { folder: 'folder' },
    FindDocumentsByMetadataActivity: { folders: 'folder', documents: 'document' },
    FindEOSParentFolderActivity: { document: 'document', folder: 'folder' },
    FindFolderActivity: { folders: 'folder' },
    FullPageEditFormActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant' },
    FullPageFillFormActivity: { formId: 'form', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant', documents: 'document' },
    GetPathActivity: { document: 'document', folder: 'folder' },
    GetTrackedContentActivity: { sourceDocument: 'document' },
    MergeTrackedContentActivity: { sourceDocument: 'document', resultDocumentFolderProperty: 'folder' },
    RemoveWatchedDocumentsActivity: { documents: 'document', users: 'participant' },
    RenameDocumentActivity: { documents: 'document' },
    ResourceVariableActivity: { to: 'participant' },
    DataReviewActivity: { documents: 'document', documentAttributes: 'documentAttribute', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant' },
    ReviewAndSendForExternalReviewActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', recipient: 'participant', watchers: 'participant', notificationFromAddress: 'participant' },
    ReviewAndSendForSignatureActivity: { sender: 'participant', esignatureRecipients: 'esignatureRecipient', esignatureDocuments: 'esignatureDocument', esignatureTemplates: 'esignatureTemplate', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant', document: 'document' },
    RoutingActivity: { documents: 'document', assignedUsers: 'participant', assignedWorkerPools: 'taskGroup', assignedWorkerPoolUsers: 'participant', notificationFromAddress: 'participant' },
    SalesforceEtlActivity: { configDocument: 'document', docLauncherForm: 'docLauncherForm' },
    ScheduleDocumentReminderActivity: { documents: 'document', sender: 'participant', recipients: 'participant' },
    SearchActivity: { folders: 'folder' },
    SendForExternalReviewNewActivity: { documents: 'document', sender: 'participant', recipient: 'participant', watchers: 'participant' },
    SendForSignatureActivity: { sender: 'participant', esignatureRecipients: 'esignatureRecipient', document: 'document', esignatureDocuments: 'esignatureDocument', esignatureTemplates: 'esignatureTemplate' },
    SplitDocumentActivity: { sourceDocument: 'document', targetFolder: 'folder' },
    UpdateDocumentKeywordActivity: { documents: 'document' },
    UpdateDocumentMetadataActivity: { documents: 'document' },
    UpdateFolderDescriptionActivity: { folders: 'folder' },
    UpdateFolderMetadataActivity: { folders: 'folder' },
    UpdateSecurityActivity: { documents: 'document', folders: 'folder', users: 'participant' },
    UpdateVariableFromCSVActivity: { documents: 'document' },
    UpdateVariableFromXMLActivity: { documents: 'document' },
    UseNavigatorAIActivity: { document: 'document' },
    WaitForExternalReviewActivity: { documents: 'document' },
    WaitForSignatureActivity: { sender: 'participant', document: 'document' },
    WatermarkDocumentActivity: { sourceDocument: 'document', targetFolder: 'folder', watermarkImageDocument: 'document' },
    WorkflowActivity: { workflow: 'workflow' },
    WriteTextDocumentActivity: { targetFolder: 'folder' },
    XmlMergeDocumentActivity: { selectTemplate: 'document', targetFolder: 'folder' },
    EditClmAgreementAttributesActivity: { documents: 'document', parentDocument: 'document' },
};

const chooserSources = {
    document: ['path', 'variable', 'specific'],
    folder: ['path', 'variable', 'specific'],
    participant: [
        'user',
        'contact',
        'group',
        'email',
        'phone',
        'variable',
    ],
    taskGroup: ['taskGroup', 'variable'],
    group: ['group', 'variable'],
    form: ['form', 'variable'],
    docLauncherForm: ['docLauncherForm'],
    documentAttribute: ['attribute', 'variable'],
    metadataGroup: ['metadataGroup'],
    esignatureRecipient: ['recipient'],
    esignatureTemplate: ['template'],
    workflow: ['workflow', 'expression'],
};

const outputVariableFields = {
    AppendTextDocumentActivity: { outputXml: ['Document', 'CustomXml'] },
    ApproveDocumentsActivity: { outputComments: ['Text'] },
    ChoiceActivity: { outputComments: ['Text'] },
    ChooseDocumentsActivity: {
        outputDocuments: ['Document'],
        outputComments: ['Text'],
    },
    ChooseUsersActivity: {
        outputUsers: ['Actor'],
        outputComments: ['Text'],
    },
    MergePdfDocumentActivity: { outputDocuments: ['Document'] },
    CompareDocumentVersionsActivity: {
        outputDocumentsProperty: ['Document'],
    },
    CompareDocumentsActivity: { outputDocumentsProperty: ['Document'] },
    CompareTrackedContentActivity: {
        outputXml: ['Document', 'CustomXml'],
    },
    ConvertJsonToXmlActivity: { outputVariable: ['CustomXml', 'Text'] },
    CopyMoveDocumentActivity: { outputDocuments: ['Document'] },
    CopyFolderActivity: { outputFolders: ['Folder'] },
    CreateFolderActivity: { outputFolders: ['Folder'] },
    CreateLinkActivity: { outputDocuments: ['Document'] },
    InsertSalesforceActivity: { outputIdVariable: ['Text'] },
    FindOrCreateSalesForceFolderActivity: { outputFolders: ['Folder'] },
    UpdateXMLVariableFromCSVActivity: { outputXml: ['CustomXml'] },
    CreateDocumentActivity: { outputDocuments: ['Document'] },
    DataReconciliationActivity: { outputXML: ['CustomXml'] },
    DecisionActivity: { outputDecision: ['Text'] },
    DocLauncherActivity: {
        outputXmlDocument: ['Document'],
        outputXmlVariable: ['CustomXml'],
    },
    EditDocumentsActivity: { outputComments: ['Text'] },
    EditFormActivity: {
        outputDocuments: ['Document'],
        outputComments: ['Text'],
    },
    EvaluateXPathActivity: { outputXmlVariable: ['CustomXml'] },
    ExcelEtlActivity: { outputXml: ['CustomXml'] },
    ExtractPdfFieldsActivity: { fieldXmlVariable: ['CustomXml'] },
    FillFormActivity: {
        outputDocuments: ['Document'],
        outputComments: ['Text'],
    },
    GetDocumentAttachmentsActivity: { outputDocuments: ['Document'] },
    FindDocumentActivity: { outputDocuments: ['Document'] },
    FindDocumentsByFolderActivity: { outputDocuments: ['Document'] },
    FindDocumentsByMetadataActivity: { outputDocuments: ['Document'] },
    FindEOSParentFolderActivity: { outputXmlVariable: ['Folder'] },
    FindFolderActivity: { outputFolders: ['Folder'] },
    FindUserActivity: { outputActorVariableName: ['Actor'] },
    FindOrCreateEOSFolderActivity: { outputFolders: ['Folder'] },
    FullPageEditFormActivity: {
        outputDocuments: ['Document'],
        outputComments: ['Text'],
    },
    FullPageFillFormActivity: {
        outputDocuments: ['Document'],
        outputComments: ['Text'],
    },
    GetNextAutoNumberValueActivity: { valueVariable: ['Text', 'Number'] },
    GetPathActivity: { outputVariable: ['Text'] },
    GetTrackedContentActivity: {
        outputXml: ['CustomXml', 'Document'],
    },
    HttpClientActivity: {
        responseVariable: ['Text', 'CustomXml'],
        responseStatusCodeVariable: ['Number', 'Text'],
        responseHeadersXmlVariable: ['CustomXml'],
    },
    WebServiceActivity: { outputVariable: ['CustomXml'] },
    MergeTrackedContentActivity: {
        outputDocumentsProperty: ['Document'],
    },
    ResourceVariableActivity: { setVariable: ['Actor'] },
    DataReviewActivity: { outputXML: ['CustomXml'] },
    ReviewAndSendForExternalReviewActivity: {
        outputComments: ['Text'],
    },
    ReviewAndSendForSignatureActivity: { outputComments: ['Text'] },
    RoutingActivity: {
        outputRoute: ['Text'],
        outputComments: ['Text'],
        outputFolders: ['Folder'],
    },
    SalesforceEtlActivity: { outputXmlVariable: ['CustomXml'] },
    SearchActivity: {
        outputFolders: ['Folder'],
        outputDocuments: ['Document'],
    },
    SendForExternalReviewNewActivity: {
        outputComments: ['Text'],
        outputDocuments: ['Document'],
        UpdatedDocuments: ['Document'],
    },
    SendForSignatureActivity: {
        signatureAuditInfoXmlVariable: ['CustomXml'],
    },
    SplitDocumentActivity: { outputDocuments: ['Document'] },
    UpdateVariableFromXMLActivity: { outputXmlVariable: ['CustomXml'] },
    UseNavigatorAIActivity: { outputXml: ['CustomXml'] },
    WaitForExternalReviewActivity: {
        outputDocuments: ['Document'],
        UpdatedDocuments: ['Document'],
        outputComments: ['Text'],
    },
    WaitForSignal: { outputVariable: ['CustomXml'] },
    WaitForSignatureActivity: {
        envelopeId: ['Text'],
        signatureAuditInfoXmlVariable: ['CustomXml'],
    },
    WatermarkDocumentActivity: { outputDocuments: ['Document'] },
    WriteTextDocumentActivity: {
        outputXml: ['Document', 'CustomXml'],
    },
    XmlMergeDocumentActivity: { outputDocuments: ['Document'] },
};

const expressionFields = {
    AddSalesForceActivityHistoryActivity: ['subject', 'description'],
    AddSalesForceTaskActivity: ['subject', 'description'],
    ApproveDocumentsActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    ChoiceActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    ChooseDocumentsActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    ChooseUsersActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    CreateFolderActivity: ['newFolder', 'description'],
    CreateLinkActivity: ['linkName', 'linkURL', 'linkDescription'],
    CreateDocumentActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    DataReconciliationActivity: [
        'activityDisplayName',
        'stageName',
        'notificationSubject',
        'notificationBody',
    ],
    DataReviewActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    EditDocumentsActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    EditFormActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    EvaluateDocumentText: ['query', 'timeout'],
    FillFormActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    FindEOSParentFolderActivity: ['objectType'],
    FullPageEditFormActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    FullPageFillFormActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    GetNextAutoNumberValueActivity: ['autoNumberName'],
    LogActivity: ['message'],
    RenameDocumentActivity: ['newDocumentName'],
    ReviewAndSendForExternalReviewActivity: [
        'activityDisplayName',
        'stageName',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    ReviewAndSendForSignatureActivity: [
        'activityDisplayName',
        'stageName',
        'signatureSubject',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    RoutingActivity: [
        'activityDisplayName',
        'stageName',
        'options',
        'notificationFromAddress',
        'notificationSubject',
        'notificationBody',
    ],
    ScheduleDocumentReminderActivity: [
        'reminderDate',
        'subject',
        'body',
    ],
    SendEmailActivity: ['subject', 'body'],
    SendForSignatureActivity: ['signatureSubject', 'message'],
    SetWorkflowScopeNameActivity: ['scopeName'],
    SplitDocumentActivity: ['newFileName', 'deleteOriginalDocument'],
    UpdateDocumentKeywordActivity: ['keywords'],
    UpdateSalesForceActivity: [
        'salesForceObjectType',
        'salesForceFindField',
    ],
    UpdateStatusActivity: ['status'],
    UpdateVariableFromCSVActivity: ['fieldValue'],
    UpdateWorkflowOutputActivity: ['outputProperty'],
    WriteTextDocumentActivity: ['targetDocumentName'],
    XmlMergeDocumentActivity: ['documentName', 'waitForPdf'],
};

const existingVariableFields = {
    AppendTextDocumentActivity: {
        sourceXmlVariable: ['CustomXml'],
    },
    ConvertJsonToXmlActivity: {
        jsonToXmlVariable: ['Text'],
    },
    UpdateXMLVariableFromCSVActivity: {
        etlConfigXmlVariable: ['CustomXml', 'Document'],
    },
    CreateDocumentActivity: { dataSource: ['CustomXml'] },
    DocLauncherActivity: { dataSource: ['CustomXml'] },
    EvaluateXPathActivity: { inputXMLVariable: ['CustomXml'] },
    ExcelEtlActivity: {
        etlConfigXmlVariable: ['CustomXml', 'Document'],
    },
    ForLoopActivity: { loopVariable: ['Number', 'Text'] },
    XPathForEachLoopActivity: { xmlIterator: ['Iterator'] },
    SalesforceEtlActivity: {
        configXmlVariable: ['CustomXml'],
    },
    SplitDocumentActivity: {
        splitXml: ['CustomXml'],
    },
    UpdateSecurityActivity: {
        securityVariable: ['CustomXml', 'Text'],
    },
    WorkflowActivity: {
        variables: {
            variableTypes: [
                'Actor',
                'CustomXml',
                'Date',
                'Document',
                'Folder',
                'IdList',
                'Iterator',
                'Number',
                'Text',
            ],
            collection: true,
        },
        parameterVariableName: ['CustomXml'],
    },
    ReviewAndSendForSignatureActivity: {
        recipientTabInfo: ['CustomXml'],
    },
    WriteTextDocumentActivity: {
        sourceXml: ['CustomXml'],
    },
    XmlMergeDocumentActivity: { dataSource: ['CustomXml'] },
};

const legacyControlKinds = {
    Bool: 'checkbox',
    Choice: 'select',
    Color: 'color',
    Date: 'date',
    Number: 'number',
    Radio: 'radio',
    RichText: 'richText',
    String: 'text',
    Structured: 'structured',
    Textarea: 'textarea',
    Time: 'time',
    Url: 'url',
    Variable: 'variable',
};

const getProperty = (path) =>
    path?.replace(/^data\./, '').split('.')[0];

const chooserSchemaTypes = {
    document: 'Document',
    folder: 'Folder',
    participant: 'Participant',
    taskGroup: 'WorkerPool',
    group: 'Participant',
    form: 'Form',
    documentAttribute: 'DocumentAttribute',
    metadataGroup: 'MetadataGroup',
    esignatureRecipient: 'ESignatureRecipient',
    esignatureTemplate: 'ESignatureTemplate',
    workflow: 'Workflow',
};

export const resolveFieldSchema = ({
    serializedField,
    config,
    control,
}) => {
    if (typeof serializedField?.type === 'string') {
        return {
            schemaType: serializedField.type,
            source: 'fresh-step',
            verified: true,
        };
    }
    if (typeof config.schemaType === 'string') {
        return {
            schemaType: config.schemaType,
            source: 'explicit-config',
            verified: false,
        };
    }

    const chooserKind = control?.chooserKind;
    if (chooserKind && chooserSchemaTypes[chooserKind]) {
        return {
            schemaType: chooserSchemaTypes[chooserKind],
            source: 'control-contract',
            verified: false,
        };
    }
    if (
        ['outputVariable', 'existingVariable'].includes(control?.kind)
    ) {
        return {
            schemaType: 'Variable',
            source: 'control-contract',
            verified: false,
        };
    }

    const primitiveTypes = {
        Bool: 'Bool',
        Color: 'String',
        Date: 'Date',
        Number: 'Number',
        String: 'String',
        RichText: 'String',
        Textarea: 'String',
        Time: 'Time',
        Url: 'String',
    };
    if (primitiveTypes[config.type]) {
        return {
            schemaType: primitiveTypes[config.type],
            source: 'control-contract',
            verified: false,
        };
    }
    if (['Choice', 'Radio'].includes(config.type)) {
        const values = (config.choices || []).map((choice) => choice.value);
        return {
            schemaType:
                values.length > 0 &&
                values.every((value) => typeof value === 'number')
                    ? 'Number'
                    : 'String',
            source: 'control-contract',
            verified: false,
        };
    }
    if (config.type === 'Variable') {
        return {
            schemaType: 'Variable',
            source: 'control-contract',
            verified: false,
        };
    }

    throw new Error(
        `No serialized schema is declared for ${config.displayName || 'field'}.`
    );
};

export const getFieldControl = (activityName, field) => {
    const property = getProperty(field.path);
    const addExpressionSupport = (control) =>
        expressionFields[activityName]?.includes(property)
            ? { ...control, expression: true }
            : control;
    const outputTypes =
        outputVariableFields[activityName]?.[property];
    if (field.config.schemaType === 'WebServiceDetail') {
        return addExpressionSupport({
            kind: 'webServiceDetails',
        });
    }
    if (outputTypes) {
        return addExpressionSupport({
            kind: 'outputVariable',
            variableTypes: outputTypes,
        });
    }
    const existingVariableConfig =
        existingVariableFields[activityName]?.[property];
    if (existingVariableConfig) {
        const normalizedVariableConfig = Array.isArray(
            existingVariableConfig
        )
            ? { variableTypes: existingVariableConfig }
            : existingVariableConfig;
        return addExpressionSupport({
            kind: 'existingVariable',
            collection: false,
            ...normalizedVariableConfig,
        });
    }
    const chooserKind = chooserFields[activityName]?.[property];
    if (chooserKind) {
        if (chooserKind === 'esignatureRecipient') {
            return addExpressionSupport({
                kind: 'esignatureRecipients',
            });
        }
        if (chooserKind === 'esignatureDocument') {
            return addExpressionSupport({
                kind: 'esignatureDocuments',
            });
        }
        if (chooserKind === 'workflow') {
            return addExpressionSupport({
                kind: 'childWorkflow',
            });
        }
        if (
            [
                'documentAttribute',
                'metadataGroup',
                'esignatureTemplate',
                'form',
                'docLauncherForm',
            ].includes(chooserKind)
        ) {
            return addExpressionSupport({
                kind: 'tenantCatalog',
                chooserKind,
                schemaType: field.config.schemaType,
                collection:
                    field.config.isArray === true ||
                    [
                        'documentAttribute',
                        'esignatureTemplate',
                        'form',
                        'docLauncherForm',
                    ].includes(chooserKind),
            });
        }
        return addExpressionSupport({
            kind: 'chooser',
            chooserKind,
            sources: chooserSources[chooserKind],
            implemented: [
                'document',
                'folder',
                'participant',
                'taskGroup',
                'group',
            ].includes(chooserKind),
        });
    }
    return addExpressionSupport({
        kind: legacyControlKinds[field.config.type] || 'text',
    });
};

export const getFieldEvidence = (activityName, field, isBaseline) => ({
    source: isBaseline ? 'fresh-step' : 'configured-reference',
    activityName,
    property: getProperty(field.path),
    verified: isBaseline,
});

export {
    chooserFields,
    existingVariableFields,
    expressionFields,
    outputVariableFields,
};
