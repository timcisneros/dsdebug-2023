import { decodeClmText } from './decodeClmText.js';
import { findTemplateReferences } from './templateReferences.js';

const supportedTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList']);
const textTypes = new Set(['String', 'Number', 'Date', 'User']);

// For-Each's selected iterator and an iterator declaration's source path have
// different rules. These selection rules come from the recorded CLM runs;
// declaration paths must not use this decoder or strip namespace-like names.
export const findIteratorSelectionReferences = (selection, path = 'xmlIterator') => {
    const typed = selection?.type === 'Variable';
    const value = typed ? selection.value : selection;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = () => ({ references: [], diagnostics: [{ path,
        code: 'unsupported-iterator-selection',
        message: 'DSDebug could not resolve the iterator selection configured in this loop.',
    }] });
    if (!value || (typed ? !supportedTypes.has(value.type) : value.type !== 'String') || typeof value.value !== 'string')
        return unsupported();
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    const decoded = decodeClmText(text).text;
    const found = findTemplateReferences(text);
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) {
        // String and Iterator tag expansion were executed in CLM. Other
        // imported formats remain unresolved until their evaluation is known.
        if (!['String', 'Iterator'].includes(value.type)) return unsupported();
        return {
            references: found.references.map(ref => ({ ...ref, path: location, source: 'template', access: 'read' })),
            diagnostics: [
                ...found.diagnostics.map(issue => ({ ...issue, path: location })),
                ...(found.references.length || !found.diagnostics.length
                    ? [{ path: location, code: 'dynamic-iterator-selection', message: 'Iterator target could not be resolved from this text.' }] : []),
            ],
        };
    }
    // Text-valued selections strip leading Variable/XmlVariables prefixes.
    // System is a literal part of the local name in this control.
    const name = textTypes.has(value.type) ? decoded.replace(/^(?:(?:Variable|XmlVariables)\.)+/i, '') : decoded;
    if (!name) return unsupported();
    return { references: [{ value: name, path: location, source: typed ? 'variable' : 'field',
        access: 'unknown', targetKind: 'key', runtimeName: true, namespace: 'XmlVariables',
        ...(name !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
