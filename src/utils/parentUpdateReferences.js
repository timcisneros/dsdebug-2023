import { decodeClmText } from './decodeClmText.js';
import { findClmTextReferences, findTemplateReferences } from './templateReferences.js';

const scalarTypes = new Set(['String', 'Number', 'Date', 'User']);
const xmlTypes = new Set(['Xml', 'Iterator', 'IdList']);
export const isParentUpdateInput = (activity, path) => activity === 'UpdateParentVariableActivity' &&
    /^variableUpdates\.value\.\d+\.variableValue$/.test(path);
export const unresolvedParentUpdateInput = path => ({ path, code: 'unsupported-parent-update-input',
    message: 'DSDebug could not resolve this input to the parent variable update.',
});

// Parent updates have their own input conversion: Content uses a full local
// key, XML selectors use paths, and String text can evaluate qualified names.
// The target remains in the parent workflow's scope.
export const findParentUpdateReferences = (field, path) => {
    const typed = field?.type === 'Variable', value = typed ? field.value : field;
    const location = `${path}.value${typed ? '.value' : ''}`;
    const unsupported = () => ({ references: [], diagnostics: [unresolvedParentUpdateInput(path)] });
    if (!typed && value?.type !== 'String') {
        // Plain literal values need no trace entry. A reference-like payload
        // in another imported literal format still needs its own evidence.
        const found = findClmTextReferences(value?.value);
        return found.references.length || found.diagnostics.length ? unsupported() : { references: [], diagnostics: [] };
    }
    if (typeof value?.value !== 'string') return unsupported();
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    const decoded = decodeClmText(text).text;
    if (!typed && value.type === 'String') {
        const found = findClmTextReferences(text, { decode: false });
        // Encoded evaluations need independent controls; do not borrow the
        // top-level Log field's HTML-decoding behavior for these nested values.
        if (decoded !== text && (found.references.length || decoded.includes('<%#'))) return unsupported();
        return {
            references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
            diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
        };
    }
    if (!typed) return unsupported();
    if (text.includes('<%#') || decoded.includes('<%#')) {
        if (value.type !== 'String' || decoded !== text) return unsupported();
        const found = findTemplateReferences(text, { decode: false });
        if (!found.references.length && !found.diagnostics.length) return unsupported();
        return {
            references: found.references.map(ref => ({ ...ref, path: location, source: 'template', access: 'read' })),
            diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
        };
    }
    if (/^(Variable|XmlVariables|System|Content)\./i.test(text)) return unsupported();
    const xml = xmlTypes.has(value.type), scalar = scalarTypes.has(value.type), system = value.type === 'System';
    if ((!xml && !scalar && !system && value.type !== 'Content') || ((scalar || system) && text.includes('.'))) return unsupported();
    return { references: [{ value: text, path: location, source: 'variable', access: 'read', runtimeName: true,
        targetKind: xml ? 'path' : 'key', namespace: system ? 'System' : xml ? 'XmlVariables' : 'Variable',
        ...(xml ? { requiredStorage: 'xml' } : {}),
    }], diagnostics: [] };
};
