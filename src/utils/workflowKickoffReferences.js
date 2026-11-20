import { decodeClmText } from './decodeClmText.js';
import { findClmTextReferences } from './templateReferences.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
export const isWorkflowKickoffField = (activity, path) => activity === 'WorkflowActivity' && path === 'parameterVariableName';
export const computedWorkflowKickoffDiagnostic = (activity, field, path) => isWorkflowKickoffField(activity, field) ? {
    path, code: 'dynamic-workflow-kickoff', message: 'Kickoff variable target could not be resolved from this value.',
} : null;

// Workflow kickoff evaluates the selection text before looking up the XML
// variable by full key. A dotted key is distinct from an XML child path, and
// the selector type does not add a System/Content namespace. The separate
// variables-to-pass collection must not borrow these rules.
export const findWorkflowKickoffReferences = (field, path) => {
    const typed = field?.type === 'Variable', value = typed ? field.value : field;
    const location = `${path}.value${typed ? '.value' : ''}`;
    const unsupported = () => ({ references: [], diagnostics: [{ path,
        code: 'unsupported-workflow-kickoff', message: 'DSDebug could not resolve this kickoff variable selection.',
    }] });
    if (typeof value?.value !== 'string' || (typed ? !selectionTypes.has(value.type) : value.type !== 'String')) return unsupported();
    const text = value.value, decoded = decodeClmText(text).text;
    if (!text) return { references: [], diagnostics: [] };
    const found = findClmTextReferences(text);
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) {
        // Separate positive controls establish qualified text and merge tags
        // across the nine selector types (including the rate-limited reruns).
        return {
            references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
            diagnostics: [...found.diagnostics.map(issue => ({ ...issue, path: location })),
                computedWorkflowKickoffDiagnostic('WorkflowActivity', path, location)],
        };
    }
    return { references: [{ value: decoded, path: location, source: typed ? 'variable' : 'field', access: 'read',
        namespace: 'XmlVariables', runtimeName: true, targetKind: 'key',
        ...(decoded !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
