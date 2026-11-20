import { decodeClmText } from './decodeClmText.js';
import { findClmTextReferences, findTemplateReferences } from './templateReferences.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
const participantTypes = new Set(['String', 'Number', 'Date', 'User']);

export const isUserInputField = (cell, path) => cell.activityName === 'FindUserActivity'
    ? ['searchField', 'searchValue'].includes(path)
    : cell.activityName === 'ResourceVariableActivity' && (path === 'to' ||
        (cell.to?.type === 'Participant' && /^to\.value\.\d+$/.test(path)));

// Resource Variable resolves typed names, whereas Find User evaluates text.
// Participant entries have their own evaluation boundary. These rules are
// scoped to the activities exercised in clm-user-runtime.json.
export const findUserInputReferences = (field, path, activity) => {
    const resource = activity === 'ResourceVariableActivity';
    const nested = path !== 'to';
    if (resource && !nested && field?.type === 'Participant' && Array.isArray(field.value)) return null;
    const typed = field?.type === 'Variable';
    const email = resource && field?.type === 'Email';
    const value = typed || email ? field.value : field;
    const location = typed || email ? `${path}.value.value` : `${path}.value`;
    const unsupported = (at = location) => ({ references: [], diagnostics: [{ path: at,
        code: 'unsupported-user-selection', message: 'DSDebug could not resolve this user lookup selection.',
    }] });
    if (resource && ['User', 'Contact', 'Group', 'Queue'].includes(field?.type) && field.value?.type === 'Guid' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(field.value.value))
        return { references: [], diagnostics: [] };
    if (!value || typeof value.value !== 'string' || (typed ? !selectionTypes.has(value.type) : value.type !== 'String'))
        return unsupported(path);
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    // Participant entries did not expand encoded tags/names like the direct
    // field. Do not apply the direct field's decode pass across this boundary.
    const decode = !(resource && nested);
    const found = (resource && typed ? findTemplateReferences : findClmTextReferences)(text, { decode });
    const parsed = {
        references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
        diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
    };
    if (resource && nested && decodeClmText(text).text !== text) return unsupported();
    if (!typed) return parsed;
    const decoded = decode ? decodeClmText(text).text : text;
    if (!resource) {
        // The failed bare typed selections do not prove a variable lookup.
        // Keep them unresolved; retain the text reads established separately.
        return found.references.length || found.diagnostics.length ? parsed : unsupported();
    }
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) {
        // A nested computed participant did not resolve like the direct field.
        // Its failure does not identify which variable CLM attempted to read.
        if (nested) return unsupported();
        parsed.diagnostics.push({ path: location, code: 'dynamic-user-selection',
            message: 'User variable target could not be resolved from this text.',
        });
        return parsed;
    }
    if (nested && !participantTypes.has(value.type)) return unsupported();
    const name = !nested ? decoded.replace(/^Variable\./i, '') : decoded;
    // Populated full dotted-key controls have not been established for this
    // chooser. The path failures alone cannot establish a lookup identity.
    if (!name || name.includes('.')) return unsupported();
    return { references: [{ value: name, path: location, source: 'variable', access: 'read',
        runtimeName: true, targetKind: 'key', namespace: 'Variable',
        ...(name !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
