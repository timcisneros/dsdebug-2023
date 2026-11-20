import { decodeClmText } from './decodeClmText.js';

// CLM inserts these tags when variables are dragged into text fields.
// Match explicit merge syntax, never ordinary occurrences of a variable name.
export const findTemplateReferences = (text, { decode = true } = {}) => {
    if (typeof text !== 'string') return { references: [], diagnostics: [] };
    const references = [];
    const diagnostics = [];
    const decoded = decode ? decodeClmText(text) : { text, sourceOffset: offset => offset };
    const tags = /<%#([\s\S]*?)%>/g;
    for (const match of decoded.text.matchAll(tags)) {
        const offset = decoded.sourceOffset(match.index);
        const location = {
            offset,
            line: text.slice(0, offset).split('\n').length,
            column: offset - text.lastIndexOf('\n', offset - 1),
        };
        // CLM permits percent signs in variable names, but the live runtime
        // leaves tags containing those names literal. Do not count them as reads.
        const parts = /^(Variable|XmlVariables|System)\.([^\s<>%]+)$/i.exec(match[1]);
        if (parts) {
            references.push({ value: parts[2], namespace: { variable: 'Variable', xmlvariables: 'XmlVariables', system: 'System' }[parts[1].toLowerCase()], ...location });
        } else if (/^\^[\p{L}\p{N}_]+(?:\.[^\s<>%]+)?$/u.test(match[1])) {
            references.push({ value: match[1], namespace: 'Caret', ...location });
        } else if (!/^(Variable|XmlVariables|System)\./i.test(match[1]) && /^[^\s<>%]+$/.test(match[1])) {
            // Only the workflow index can establish whether an unqualified tag
            // names a variable. CLM leaves an unknown unqualified name as text.
            references.push({ value: match[1], namespace: 'Unqualified', ...location });
        } else {
            diagnostics.push({
                ...location, code: 'unsupported-merge-tag',
                message: 'DSDebug does not recognize this merge tag.',
            });
        }
    }
    return { references, diagnostics };
};

// Use only for fields verified to evaluate bare qualified text. A typed
// variable picker has different namespace rules and must not use this parser.
export const findClmTextReferences = (text, { decode = true } = {}) => {
    const found = findTemplateReferences(text, { decode });
    if (typeof text !== 'string' || found.references.length || found.diagnostics.length) return found;
    const decoded = decode ? decodeClmText(text).text : text;
    const prefix = /^(Variable|XmlVariables|System)\./i.exec(decoded);
    if (!prefix) return found;
    const location = { offset: 0, line: 1, column: 1 };
    if (prefix[0].length === decoded.length) return { references: [], diagnostics: [{
        ...location, code: 'missing-text-target', message: 'The variable lookup has no name.',
    }] };
    return { references: [{ value: decoded, lookup: 'GetVariableValue', source: 'text', ...location,
        ...(decoded !== text ? { sourceValue: text } : {}),
    }], diagnostics: [] };
};
