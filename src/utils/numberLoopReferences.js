import { decodeClmText } from './decodeClmText.js';
import { findClmTextReferences, findTemplateReferences } from './templateReferences.js';

const counterTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList']);
const limitTypes = new Set(['String', 'Number', 'Xml', 'User', 'Content']);

// For Loop's two fields have different runtime meanings. The counter selects
// a full collection key; the limit evaluates text even inside a Variable wrapper.
// These rules are recorded in clm-loop-effects-runtime.json, revisions 1.24–1.26.
export const findNumberLoopReferences = (field, path) => {
    const counter = path === 'loopVariable';
    const typed = field?.type === 'Variable';
    const value = typed ? field.value : field;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = () => ({ references: [], diagnostics: [{ path,
        code: counter ? 'unsupported-loop-counter' : 'unsupported-loop-limit',
        message: counter ? 'DSDebug could not resolve the counter selection configured in this loop.'
            : 'DSDebug could not resolve the limit configured in this loop.',
    }] });
    if (!value || typeof value.value !== 'string' || !(typed
        ? (counter ? counterTypes : limitTypes).has(value.type)
        : ['String', 'Number'].includes(value.type))) return unsupported();
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    if (!counter) {
        const found = findClmTextReferences(text);
        return {
            references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
            diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
        };
    }
    const decoded = decodeClmText(text).text;
    const found = findTemplateReferences(text);
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) {
        // Number selections with merge tags were executed in CLM. Do not infer
        // tag expansion for other imported counter formats from that observation.
        if (!typed || value.type !== 'Number') return unsupported();
        return {
            references: found.references.map(ref => ({ ...ref, path: location, source: 'template', access: 'read' })),
            diagnostics: [
                ...found.diagnostics.map(issue => ({ ...issue, path: location })),
                ...(found.references.length || !found.diagnostics.length ? [{ path: location,
                    code: 'dynamic-loop-counter', message: 'Loop counter target could not be resolved from this text.',
                }] : []),
            ],
        };
    }
    // Selection and update destinations differed for an imported qualified key.
    // Preserve the selected key without claiming a write or a computed value.
    return { references: [{ value: decoded, path: location, source: typed ? 'variable' : 'field',
        access: 'unknown', runtimeName: true, targetKind: 'key', namespace: 'Variable',
        ...(decoded !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
