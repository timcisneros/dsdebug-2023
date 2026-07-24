const PARITY_NAME = /^DSDebug Parity(?:\b|[-_:])/i;

export const isParityDefinition = (definition) =>
    PARITY_NAME.test(definition?.name || '');

export const assertParityDefinition = (definition) => {
    if (!isParityDefinition(definition)) {
        throw new Error(
            "Runner access is restricted to workflows named 'DSDebug Parity…'."
        );
    }
    return definition;
};

export const resolveParityDefinition = (definitions, selector) => {
    const exact = definitions.filter(
        (definition) =>
            definition.definitionUid === selector ||
            definition.name === selector
    );
    if (exact.length !== 1) {
        throw new Error(
            exact.length === 0
                ? `Workflow definition '${selector}' was not found.`
                : `Workflow definition '${selector}' is ambiguous.`
        );
    }
    return exact[0];
};

export const validateParityScenario = (scenario, definitions) => {
    if (
        scenario?.format !== 'dsdebug.clm-parity-scenario' ||
        scenario.version !== 1 ||
        scenario.safe !== true
    ) {
        throw new Error(
            'The scenario must use format dsdebug.clm-parity-scenario version 1 and explicitly set safe to true.'
        );
    }
    const definition = resolveParityDefinition(
        definitions,
        scenario.definitionUid
    );
    if (!definition.published || definition.suspended) {
        throw new Error(
            'The parity workflow must be published and active.'
        );
    }
    assertParityDefinition(definition);
    const expectedStatus = scenario.expect?.status;
    if (
        expectedStatus !== undefined &&
        (typeof expectedStatus !== 'string' ||
            !expectedStatus.trim())
    ) {
        throw new Error(
            'Scenario expect.status must be a non-empty string.'
        );
    }
    const inputs = scenario.inputs || {};
    const unsupportedInputs = Object.keys(inputs).filter(
        (key) => !['documents', 'params'].includes(key)
    );
    if (unsupportedInputs.length > 0) {
        throw new Error(
            `Unsupported Start input(s): ${unsupportedInputs.join(', ')}.`
        );
    }
    if (
        inputs.documents !== undefined &&
        (!Array.isArray(inputs.documents) ||
            inputs.documents.some(
                (value) => typeof value !== 'string'
            ))
    ) {
        throw new Error(
            'Start input documents must be an array of document UID strings.'
        );
    }
    if (
        inputs.params !== undefined &&
        typeof inputs.params !== 'string'
    ) {
        throw new Error('Start input params must be a string.');
    }
    return {
        definition,
        inputs: {
            documents: [...(inputs.documents || [])],
            params: inputs.params || '',
        },
        expectedStatus: expectedStatus?.trim() || '',
        timeoutMs: Math.min(
            Math.max(Number(scenario.timeoutMs) || 30000, 1000),
            120000
        ),
    };
};

export const normalizeWorkflowInstances = (payload) => {
    const parsed =
        typeof payload?.data === 'string'
            ? JSON.parse(payload.data)
            : payload?.data ?? payload;
    const instances =
        parsed?.Instances ?? parsed?.instances ?? parsed?.items ?? [];
    if (!Array.isArray(instances)) {
        throw new Error(
            'LoadInstances did not return an instance collection.'
        );
    }
    return instances.map((instance) => ({
        instanceUid:
            instance.InstanceUid ??
            instance.WorkflowInstanceUid ??
            instance.Uid ??
            instance.Id ??
            null,
        definitionUid:
            instance.DefinitionUid ??
            instance.WorkflowDefinitionUid ??
            null,
        name: instance.Name ?? instance.WorkflowName ?? '',
        status:
            instance.Status ??
            instance.State ??
            instance.WorkflowStatus ??
            '',
        started:
            instance.Started ??
            instance.StartDate ??
            instance.CreatedDate ??
            null,
        completed:
            instance.Completed ??
            instance.CompletedDate ??
            instance.EndDate ??
            null,
        monitorUrl:
            instance.MonitorUrl ??
            instance.ViewUrl ??
            instance.Url ??
            null,
    }));
};
