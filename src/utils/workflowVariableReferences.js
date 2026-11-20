import { decodeClmText } from './decodeClmText.js';
import { findTemplateReferences } from './templateReferences.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList']);
export const isWorkflowVariablesField = (activity, path) => activity === 'WorkflowActivity' && path === 'variables';
export const computedWorkflowVariablesDiagnostic = (activity, field, path) => isWorkflowVariablesField(activity, field) ? {
    path, code: 'dynamic-workflow-variables', message: 'Variables passed to the child could not be resolved from this value.',
} : null;

// The collection expands merge tags, then selects full local keys. Its nested
// strings keep HTML entities; kickoff's top-level decoding does not apply here.
// System/Content entries did not transfer the populated local controls, so
// they cannot borrow the other selector types' lookup or read classification.
export const findWorkflowVariableReferences = (field, path) => {
    const references = [], diagnostics = [];
    const unsupported = location => diagnostics.push({ path: location, code: 'unsupported-workflow-variable-selection',
        message: 'DSDebug could not resolve this variable selection for the child workflow.',
    });
    if (field?.type !== 'Variable' || !Array.isArray(field.value)) {
        unsupported(path);
        return { references, diagnostics };
    }
    for (const [i, entry] of field.value.entries()) {
        const location = `${path}.value.${i}.value`;
        if (entry == null || entry.value === '') continue;
        if (!selectionTypes.has(entry.type) || typeof entry.value !== 'string') {
            unsupported(location);
            continue;
        }
        const value = entry.value;
        if (/^(Variable|XmlVariables|System|Content)\./i.test(value)) {
            unsupported(location);
            continue;
        }
        const found = findTemplateReferences(value, { decode: false });
        if (found.references.length || found.diagnostics.length) {
            references.push(...found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })));
            diagnostics.push(...found.diagnostics.map(issue => ({ ...issue, path: location })),
                computedWorkflowVariablesDiagnostic('WorkflowActivity', path, location));
        } else if (value.includes('<%#') || decodeClmText(value).text.includes('<%#')) {
            unsupported(location);
        } else {
            references.push({ value, path: location, source: 'variable', access: 'read', runtimeName: true, targetKind: 'key' });
        }
    }
    return { references, diagnostics };
};
