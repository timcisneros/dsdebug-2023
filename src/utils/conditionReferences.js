import { findClmTextReferences, findTemplateReferences } from './templateReferences.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System']);
const xmlTypes = new Set(['Xml', 'Iterator', 'IdList']);
const groupPattern = activity => activity === 'RuleActivity' ? /^condition\.value(?:\.conditions\.\d+)*$/
    : activity === 'DecisionActivity' ? /^decisions\.value\.decisions\.\d+\.condition(?:\.conditions\.\d+)*$/ : null;

export const isConditionGroupPath = (activity, path) => groupPattern(activity)?.test(path) === true;
export const isConditionOperandPath = (activity, path) => /\.(?:leftOperand|rightOperand)$/.test(path) &&
    isConditionGroupPath(activity, path.replace(/\.(?:leftOperand|rightOperand)$/, ''));

// Rule and Decision have different text/selection evaluation. These distinctions
// come from clm-condition-runtime.json, not from the shared condition editor.
export const findConditionReferences = (field, path, activity) => {
    const typed = field?.type === 'Variable';
    const value = typed ? field.value : field;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = () => ({ references: [], diagnostics: [{ path,
        code: 'unsupported-condition-operand', message: 'DSDebug could not resolve this condition operand.',
    }] });
    if (!value || typeof value.value !== 'string' || (typed ? !selectionTypes.has(value.type) : value.type !== 'String'))
        return unsupported();
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    // Condition operands preserve literal entities, even when CLM's history
    // renderer displays those entities as decoded text.
    const found = (!typed && activity === 'DecisionActivity' ? findClmTextReferences : findTemplateReferences)(text, { decode: false });
    const parsed = {
        references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
        diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
    };
    if (!typed) return parsed;
    if (found.references.length || found.diagnostics.length || text.includes('<%#')) {
        // Rule's computed names were demonstrated. Decision returned neither
        // the source text nor the selected value in the matching probes; that
        // does not justify claiming a read or inventing an evaluation rule.
        if (value.type === 'System' || activity === 'DecisionActivity') return unsupported();
        if (activity === 'RuleActivity' && (found.references.length || !found.diagnostics.length)) parsed.diagnostics.push({
            path: location, code: 'dynamic-condition-selection', message: 'Condition variable target could not be resolved from this text.',
        });
        return parsed;
    }
    if (!xmlTypes.has(value.type) && text.includes('.')) return { references: [], diagnostics: [{ path: location,
        code: 'unsupported-condition-path', message: 'DSDebug could not resolve this condition variable path.',
    }] };
    return { references: [{ value: text, path: location, source: 'variable', access: 'read', runtimeName: true,
        targetKind: xmlTypes.has(value.type) ? 'path' : 'key',
        namespace: value.type === 'System' ? 'System' : xmlTypes.has(value.type) ? 'XmlVariables' : 'Variable',
    }], diagnostics: [] };
};
