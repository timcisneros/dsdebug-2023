const documentData = (document) => document.session?.data ?? document.initialData;

const startCell = (document) =>
    documentData(document)?.cells.find((cell) => cell.activityName === 'StartActivity');

const definitionName = (document) => startCell(document)?.workflowName?.value;

const literalString = (value) =>
    typeof value === 'string' ? value : value?.type === 'String' ? value.value : undefined;

const readDefinition = (value) => {
    const name = literalString(value?.name);
    const version = literalString(value?.version) ?? value?.version;
    const fixedVersion = typeof version === 'string' || Number.isFinite(version);
    if (typeof name !== 'string' || !name.trim() || (version != null && !fixedVersion)) return null;
    return { name, version: version == null || version === '' ? null : String(version) };
};

export const getChildWorkflowReference = (field) => {
    if (field?.type === 'Expression' || field?.value?.name?.type === 'Expression' ||
        field?.value?.version?.type === 'Expression') return { status: 'dynamic' };
    const definition = field?.type === 'Definition' && readDefinition(field.value);
    return definition ? { status: 'literal', ...definition } : { status: 'unconfigured' };
};

export const workflowCallKey = (documentId, stepId) => JSON.stringify([documentId, stepId]);

export const buildWorkflowRelationships = (documents, associations) => {
    const documentsById = new Map(documents.map((document) => [document.id, document]));
    const documentsByName = new Map();
    for (const document of documents) {
        const name = definitionName(document);
        if (!name) continue;
        if (!documentsByName.has(name)) documentsByName.set(name, []);
        documentsByName.get(name).push(document);
    }

    const calls = new Map();
    const callersByDocument = new Map();
    for (const document of documents) {
        for (const cell of documentData(document).cells) {
            if (cell.activityName !== 'WorkflowActivity') continue;
            const key = workflowCallKey(document.id, cell.id);
            const reference = getChildWorkflowReference(cell.workflow);
            const candidates = documentsByName.get(reference.name) ?? [];
            const association = associations.get(key);
            const target = association && association.name === reference.name && association.version === reference.version
                ? candidates.find((candidate) => candidate.id === association.targetId)
                : undefined;
            const call = { key, documentId: document.id, cell, reference, candidates, target };
            calls.set(key, call);
            if (target) {
                if (!callersByDocument.has(target.id)) callersByDocument.set(target.id, []);
                callersByDocument.get(target.id).push(call);
            }
        }
    }
    return { calls, callersByDocument, documentsById };
};

export const workflowLabel = (document) => {
    const title = definitionName(document) || document.session?.title || 'Untitled workflow';
    return document.filename ? `${title} (${document.filename})` : title;
};

export const workflowStepLabel = (cell) => literalString(cell.name) || cell.activityName;

export const getChildOutputSteps = (call) => call.target
    ? documentData(call.target).cells.filter((cell) =>
        cell.activityName === 'UpdateWorkflowOutputActivity' &&
        (cell.outputProperty?.type === 'Expression' || cell.outputProperty?.value))
    : [];

export const getWorkflowDeclaration = (document, name) => {
    const declarations = startCell(document)?.definedVariables?.value;
    if (!Array.isArray(declarations)) return undefined;
    const matches = declarations.filter((entry) => entry?.value?.name === name);
    return matches.length === 1 ? matches[0] : undefined;
};

export const getParentVariableTarget = (document, field) => {
    if (field?.type !== 'Definition') return null;
    const definition = readDefinition(field.value);
    if (!definition || definition.name !== definitionName(document)) return null;
    const variable = field.value.variable;
    if (typeof variable?.value !== 'string') return null;
    const declaration = getWorkflowDeclaration(document, variable.value);
    return declaration && declaration.type === variable.type
        ? { name: variable.value, version: definition.version }
        : null;
};

export { documentData as getWorkspaceDocumentData };
