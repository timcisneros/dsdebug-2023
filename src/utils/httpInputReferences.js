import { findClmTextReferences } from './templateReferences.js';

const textFields = new Set(['requestContent', 'url', 'method', 'protocolVersion', 'contentEncoding', 'responseEncoding']);
const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
export const isHttpHeaderField = (activity, path) => activity === 'HttpClientActivity' &&
    (path === 'headers' || /^headers\.value\.\d+(?:\.(inputName|inputValue))?$/.test(path));
export const isHttpInputField = (activity, path) => activity === 'HttpClientActivity' &&
    (textFields.has(path) || isHttpHeaderField(activity, path));

// HTTP text inputs evaluate qualified text and merge tags. A Variable wrapper
// does not make a bare name a lookup. Header entries store primitive strings;
// nested selector/expression objects are a different, unsupported format.
// See the independent field controls in clm-http-input-runtime.json.
export const findHttpInputReferences = (field, path) => {
    const unsupported = () => ({ references: [], diagnostics: [{ path,
        code: 'unsupported-http-input-selection', message: 'DSDebug could not resolve this HTTP input format.',
    }] });
    if (path === 'headers') return field?.type === 'InputUpdate' && Array.isArray(field.value) ? null : unsupported();
    if (/^headers\.value\.\d+$/.test(path)) return field && typeof field === 'object' && !Array.isArray(field) &&
        !Object.hasOwn(field, 'type') && ['inputName', 'inputValue'].some(key => Object.hasOwn(field, key)) ? null : unsupported();
    const header = path.startsWith('headers.');
    const typed = field?.type === 'Variable', value = typed ? field.value : field;
    const location = header ? path : `${path}.value${typed ? '.value' : ''}`;
    if (header ? typeof field !== 'string' :
        typeof value?.value !== 'string' || (typed
            ? !(path === 'requestContent' ? selectionTypes.has(value.type) : value.type === 'String')
            : value.type !== 'String')) return unsupported();
    // The nested header strings do not receive the top-level field's HTML
    // decode pass. Encoded tags stay text in the captured echo responses.
    const found = findClmTextReferences(header ? field : value.value, { decode: !header });
    return {
        references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
        diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
    };
};
