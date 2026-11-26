import { findWorkflowVariableReferences } from './workflowVariableReferences.js';
import { findWorkflowKickoffReferences } from './workflowKickoffReferences.js';
import {
    getParentVariableTarget,
    getWorkspaceDocumentData,
    getWorkflowDeclaration,
} from './workflowRelationships.js';

const selectInputs = (call, parent, child, field, findReferences, destinationName) => {
    const value = call.cell[field];
    if (!value) return [];
    return findReferences(value, field).references.flatMap((reference) => {
        // Literal full keys identify what is passed. Reads used to compute a
        // selection are already in the local trace and do not identify a transfer.
        if (reference.targetKind !== 'key' || reference.access !== 'read') return [];
        const source = getWorkflowDeclaration(parent, reference.value);
        const targetName = destinationName ?? reference.value;
        const target = getWorkflowDeclaration(child, targetName);
        if (!source || !target || source.type !== target.type ||
            (destinationName && target.type !== 'Xml')) return [];
        return [{ field, sourceName: reference.value, targetName, path: reference.path }];
    });
};

export const getSubWorkflowTrace = (relationships, documentId, trace) => {
    if (!trace?.variable.declared || trace.variable.type === 'System') return [];
    const links = [];
    const name = trace.variable.name;
    const outgoing = [...relationships.calls.values()].filter(
        (call) => call.documentId === documentId && call.target
    );
    const incoming = relationships.callersByDocument.get(documentId) ?? [];
    for (const call of new Set([...outgoing, ...incoming])) {
        const parent = relationships.documentsById.get(call.documentId);
        const child = call.target;
        const inParent = parent.id === documentId;
        const inChild = child.id === documentId;
        const inputs = [
            ...selectInputs(call, parent, child, 'variables', findWorkflowVariableReferences),
            ...selectInputs(call, parent, child, 'parameterVariableName', findWorkflowKickoffReferences, 'Params'),
        ];
        for (const input of inputs) {
            if (inParent && input.sourceName === name && trace.references.some((reference) =>
                reference.id === call.cell.id && reference.path === input.path)) {
                links.push({ kind: 'input', direction: 'child', call, variableName: input.targetName, ...input });
            }
            if (inChild && input.targetName === name) {
                links.push({ kind: 'input', direction: 'caller', call, variableName: input.sourceName,
                    stepId: call.cell.id, ...input });
            }
        }

        for (const cell of getWorkspaceDocumentData(child).cells) {
            if (cell.activityName === 'UpdateWorkflowOutputActivity' && inChild &&
                trace.references.some((ref) => ref.id === cell.id && ref.path.startsWith('outputProperty.'))) {
                links.push({ kind: 'output', direction: 'caller', call, stepId: cell.id, path: 'outputs.value' });
            }
            if (cell.activityName !== 'UpdateParentVariableActivity' || !Array.isArray(cell.variableUpdates?.value)) continue;
            for (const [index, update] of cell.variableUpdates.value.entries()) {
                const target = getParentVariableTarget(parent, update?.variableToConfigure);
                if (!target || !Object.hasOwn(update.variableValue ?? {}, 'value')) continue;
                const updatePath = `variableUpdates.value.${index}`;
                if (inParent && target.name === name) {
                    links.push({ kind: 'update', direction: 'child', call, stepId: cell.id,
                        path: `${updatePath}.variableToConfigure`, version: target.version, targetName: target.name });
                }
                if (inChild && trace.references.some((reference) => reference.id === cell.id &&
                    reference.path.startsWith(`${updatePath}.variableValue.`))) {
                    links.push({ kind: 'update', direction: 'caller', call, variableName: target.name,
                        stepId: cell.id, version: target.version, targetName: target.name });
                }
            }
        }
    }
    return links;
};
