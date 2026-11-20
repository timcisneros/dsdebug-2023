import { decodeClmText } from './decodeClmText.js';
import { findTemplateReferences } from './templateReferences.js';
import { normalizeResultVariableName } from './resultVariableName.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
export const isUserOutputField = (activity, path) =>
    (activity === 'ResourceVariableActivity' && path === 'setVariable') ||
    (activity === 'FindUserActivity' && path === 'outputActorVariableName');

export const computedUserOutputDiagnostic = (activity, field, path) => isUserOutputField(activity, field) ? {
    path, code: 'dynamic-output-target', message: 'Output variable target could not be resolved from this value.',
} : null;

// Resource Variable writes a path; Find User stores a full variable key.
// Failed Resource namespace controls do not establish a destination, even
// when a similarly shaped Find User output succeeds.
export const findUserOutputReferences = (field, path, activity) => {
    const resource = activity === 'ResourceVariableActivity';
    const typed = field?.type === 'Variable';
    const value = typed ? field.value : field;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = (at = location) => ({ references: [], diagnostics: [{ path: at,
        code: 'unsupported-output-selection', message: 'DSDebug could not resolve this output variable selection.',
    }] });
    if (!value || typeof value.value !== 'string' || (typed ? !selectionTypes.has(value.type)
        : !['String', 'Number'].includes(value.type))) return unsupported(path);
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    if (resource && typed && ['System', 'Content'].includes(value.type)) return unsupported();
    const decoded = decodeClmText(text).text;
    const found = findTemplateReferences(text);
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) return {
        references: found.references.map(ref => ({ ...ref, path: location, source: 'template', access: 'read' })),
        diagnostics: [...found.diagnostics.map(issue => ({ ...issue, path: location })),
            computedUserOutputDiagnostic(activity, path, location)],
    };
    const target = normalizeResultVariableName(decoded, typed ? value.type : null);
    if (!target || (resource && /^(Variable|XmlVariables|System|Content)\./i.test(target))) return unsupported();
    return { references: [{ value: target, path: location, source: typed ? 'variable' : 'field', access: 'write',
        runtimeName: true, namespace: 'Variable', targetKind: resource ? 'path' : 'key',
        ...(target !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
