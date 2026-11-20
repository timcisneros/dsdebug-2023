import { decodeClmText } from './decodeClmText.js';
import { findTemplateReferences } from './templateReferences.js';
import { normalizeResultVariableName, normalizeXmlResultVariableName } from './resultVariableName.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
const xmlTypes = new Set(['Xml', 'Iterator', 'IdList']);
const outputFields = new Set(['responseVariable', 'responseStatusCodeVariable', 'responseHeadersXmlVariable']);
export const isHttpOutputField = (activity, path) => activity === 'HttpClientActivity' && outputFields.has(path);

// HTTP's output fields have distinct name extraction rules. The body uses its
// selector type, not the declaration type; headers always use XML extraction.
// All three select full keys. See clm-http-output-runtime.json.
export const findHttpOutputReferences = (field, path) => {
    const typed = field?.type === 'Variable', value = typed ? field.value : field;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = (at = path) => ({ references: [], diagnostics: [{ path: at,
        code: 'unsupported-http-output-selection', message: 'DSDebug could not resolve this HTTP output variable selection.',
    }] });
    const supported = typed ? selectionTypes.has(value?.type)
        : path !== 'responseVariable' && value?.type === 'String';
    if (!supported || typeof value?.value !== 'string')
        return unsupported(typeof value?.value === 'string' ? location : path);
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    const decoded = decodeClmText(text).text, found = findTemplateReferences(text);
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) return {
        references: found.references.map(ref => ({ ...ref, path: location, source: 'template', access: 'read' })),
        diagnostics: [...found.diagnostics.map(issue => ({ ...issue, path: location })), {
            path: location, code: 'dynamic-output-target', message: 'Output variable target could not be resolved from this value.',
        }],
    };
    const xml = path === 'responseHeadersXmlVariable' || (path === 'responseVariable' && xmlTypes.has(value.type));
    const target = (xml ? normalizeXmlResultVariableName : normalizeResultVariableName)(decoded, typed ? value.type : undefined);
    if (!target) return unsupported(location);
    return { references: [{ value: target, path: location, source: 'variable', access: 'write',
        namespace: 'Variable', runtimeName: true, targetKind: 'key',
        ...(target !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
