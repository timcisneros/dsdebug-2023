import { decodeClmText } from './decodeClmText.js';
import { findClmTextReferences, findTemplateReferences } from './templateReferences.js';
import { normalizeResultVariableName } from './resultVariableName.js';

const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'System', 'Content']);
const computedDecisionTypes = new Set(['String', 'Xml', 'System', 'Content']);

export const isOutputXPathField = (activity, path) =>
    (activity === 'DecisionActivity' && path === 'outputDecision') ||
    (activity === 'EvaluateXPathActivity' && ['inputXMLVariable', 'xPath', 'outputXmlVariable'].includes(path));

export const computedOutputXPathDiagnostic = (activity, field, path) => {
    if (!isOutputXPathField(activity, field) || field === 'xPath') return null;
    return field === 'inputXMLVariable' ? {
        path, code: 'dynamic-xpath-source', message: 'XPath source variable could not be resolved from this value.',
    } : {
        path, code: 'dynamic-output-target', message: 'Output variable target could not be resolved from this value.',
    };
};

// Recorded separately in clm-output-xpath-runtime.json. The controls share an
// editor, but Decision destinations, XPath selections and XPath text do not
// share runtime lookup rules. In particular, destinations use full keys.
export const findOutputXPathReferences = (field, path, activity) => {
    const decision = activity === 'DecisionActivity';
    const typed = field?.type === 'Variable';
    const value = typed ? field.value : field;
    const location = typed ? `${path}.value.value` : `${path}.value`;
    const unsupported = (at = path) => ({ references: [], diagnostics: [{ path: at,
        code: decision ? 'unsupported-output-selection' : path === 'xPath' ? 'unsupported-xpath-text' : 'unsupported-xpath-selection',
        message: decision ? 'DSDebug could not resolve this output variable selection.'
            : path === 'xPath' ? 'DSDebug could not resolve the text configured for this XPath.'
                : 'DSDebug could not resolve this XPath variable selection.',
    }] });
    if (!value || typeof value.value !== 'string' || (typed ? !selectionTypes.has(value.type)
        : !(decision ? ['String', 'Number'] : ['String']).includes(value.type))) return unsupported();
    const text = value.value;
    if (!text) return { references: [], diagnostics: [] };
    const found = (path === 'xPath' ? findClmTextReferences : findTemplateReferences)(text);
    const parsed = {
        references: found.references.map(ref => ({ ...ref, path: location, source: ref.source || 'template', access: 'read' })),
        diagnostics: found.diagnostics.map(issue => ({ ...issue, path: location })),
    };
    // Even Variable wrappers in the XPath text field evaluate text. A bare
    // name is literal XPath; a qualified lookup or merge tag reads its source.
    if (path === 'xPath') return parsed;
    const decoded = decodeClmText(text).text;
    if (found.references.length || found.diagnostics.length || decoded.includes('<%#')) {
        // Preserve only the computed selection formats exercised in CLM.
        if (typed && !(decision ? computedDecisionTypes.has(value.type) : value.type === 'Xml')) return unsupported(location);
        parsed.diagnostics.push(computedOutputXPathDiagnostic(activity, path, location));
        return parsed;
    }
    let target = decoded;
    if (decision) {
        target = normalizeResultVariableName(target, typed ? value.type : null);
    } else if (/^(Variable|XmlVariables|System)\./i.test(target)) {
        // Qualified XPath source/output selections failed in the probes.
        // Their failure does not identify a target or justify prefix stripping.
        return unsupported(location);
    }
    if (!target) return unsupported(location);
    return { references: [{ value: target, path: location, source: typed ? 'variable' : 'field',
        access: path === 'inputXMLVariable' ? 'read' : 'write', runtimeName: true, targetKind: 'key',
        namespace: decision ? 'Variable' : 'XmlVariables', ...(target !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
