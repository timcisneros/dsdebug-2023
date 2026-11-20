import { decodeClmText } from './decodeClmText.js';
import { findTemplateReferences } from './templateReferences.js';
import { normalizeResultVariableName, normalizeXmlResultVariableName } from './resultVariableName.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
const xmlTypes = new Set(['Xml', 'Iterator', 'IdList']);

export const isConversionVariableField = (activity, path) => activity === 'ConvertJsonToXmlActivity' &&
    ['jsonToXmlVariable', 'xmlToJsonVariable', 'outputVariable'].includes(path);

export const computedConversionDiagnostic = (activity, field, path) => {
    if (!isConversionVariableField(activity, field)) return null;
    return field === 'outputVariable' ? {
        path, code: 'dynamic-output-target', message: 'Output variable target could not be resolved from this value.',
    } : {
        path, code: 'dynamic-conversion-source', message: 'Conversion source variable could not be resolved from this value.',
    };
};

// Conversion's two source selectors share name normalization, but only the
// JSON source interprets child paths. The XML source selects a full key.
// These are runtime observations in clm-conversion-runtime.json.
export const findConversionReferences = (field, path, activity) => {
    const output = path === 'outputVariable';
    const typed = field?.type === 'Variable';
    const value = typed ? field.value : field;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = (at = path) => ({ references: [], diagnostics: [{ path: at,
        code: output ? 'unsupported-output-selection' : 'unsupported-conversion-source',
        message: output ? 'DSDebug could not resolve this output variable selection.'
            : 'DSDebug could not resolve this conversion source selection.',
    }] });
    if (!value || typeof value.value !== 'string' || (typed ? !selectionTypes.has(value.type)
        : !['String', 'Number'].includes(value.type))) return unsupported();
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    const decoded = decodeClmText(text).text;
    const found = findTemplateReferences(text);
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) return {
        references: found.references.map(ref => ({ ...ref, path: location, source: 'template', access: 'read' })),
        diagnostics: [...found.diagnostics.map(issue => ({ ...issue, path: location })),
            computedConversionDiagnostic(activity, path, location)],
    };
    let target = decoded;
    if (output) target = normalizeResultVariableName(target, typed ? value.type : null);
    else if (!typed) target = target.replace(/^(Variable|XmlVariables)\./i, '');
    else if (['System', 'Content'].includes(value.type)) target = `${value.type}.${target}`;
    else if (!xmlTypes.has(value.type)) target = target.replace(/^XmlVariables\./i, '');
    if (!target) return unsupported(location);
    return { references: [{ value: target, path: location, source: typed ? 'variable' : 'field',
        access: output ? 'write' : 'read', runtimeName: true,
        ...(output ? { xmlResultLookup: normalizeXmlResultVariableName(decoded, typed ? value.type : null) } : {}),
        targetKind: path === 'jsonToXmlVariable' ? 'path' : 'key',
        namespace: path === 'xmlToJsonVariable' ? 'XmlVariables' : 'Variable',
        ...(target !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
