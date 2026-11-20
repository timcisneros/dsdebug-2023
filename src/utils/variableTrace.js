import { getTraceFieldContracts, isTraceValueChild } from './clmTraceContracts.js';
import { findExpressionReferences, expressionRequest, expressionKey } from './expressionReferences.js';
import { findTemplateReferences, findClmTextReferences } from './templateReferences.js';
import { describeClmVariable, knownClmVariableTypes } from './clmVariableTypes.js';
import { findIteratorSelectionReferences } from './iteratorReferences.js';
import { findNumberLoopReferences } from './numberLoopReferences.js';
import { findConditionReferences, isConditionGroupPath, isConditionOperandPath } from './conditionReferences.js';
import { computedOutputXPathDiagnostic, findOutputXPathReferences, isOutputXPathField } from './outputXPathReferences.js';
import { computedConversionDiagnostic, findConversionReferences, isConversionVariableField } from './conversionReferences.js';
import { findUserInputReferences, isUserInputField } from './userInputReferences.js';
import { computedUserOutputDiagnostic, findUserOutputReferences, isUserOutputField } from './userOutputReferences.js';
import { decodeClmText } from './decodeClmText.js';
import { findHttpOutputReferences, isHttpOutputField } from './httpOutputReferences.js';
import { findHttpInputReferences, isHttpHeaderField, isHttpInputField } from './httpInputReferences.js';
import { computedWorkflowKickoffDiagnostic, findWorkflowKickoffReferences, isWorkflowKickoffField } from './workflowKickoffReferences.js';
import { computedWorkflowVariablesDiagnostic, findWorkflowVariableReferences, isWorkflowVariablesField } from './workflowVariableReferences.js';
import { findParentUpdateReferences, isParentUpdateInput, unresolvedParentUpdateInput } from './parentUpdateReferences.js';

const list = (value) => Array.isArray(value) ? value : [];
const label = (value) => typeof value === 'string' ? value : typeof value?.value === 'string' ? value.value : '';
const activityTypes = new Set(['springcm.Step', 'springcm.Circle', 'springcm.Diamond']);
const updateActivities = new Set(['UpdateVariableActivity', 'UpdateVariableFromCSVActivity', 'UpdateParentVariableActivity']);
const selectionTypes = new Set(['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList', 'Content', 'System']);
const isAssignmentField = (activity, path) => activity === 'UpdateVariableActivity' &&
    /^variableUpdates\.value\.\d+\.variable(?:ToConfigure|Value)$/.test(path);
const evaluatesText = (activity, path) => (activity === 'LogActivity' && path === 'message.value') ||
    (activity === 'UpdateVariableActivity' && /^variableUpdates\.value\.\d+\.variableValue\.value$/.test(path));
const knownSelection = (value) => value?.type === 'Variable' && !Array.isArray(value.value) &&
    selectionTypes.has(value.value?.type) && typeof value.value?.value === 'string';
const isIteratorField = (activity, path) => activity === 'XPathForEachLoopActivity' && path === 'xmlIterator';
const ignoredFields = new Set(['definedVariables', 'attrs', 'position', 'size', 'icon', 'name', 'stepDescription', 'workflowName']);
const matchesPath = (value, name) => value === name || value.startsWith(`${name}.`);
// Path lookups use the first segment; full-key selectors are marked separately.
// A dotted declaration must not take ownership of another variable's child path.
const rootName = (path) => path.split('.')[0];
const referenceName = (ref, value = ref.value) => ref.targetKind === 'key'
    ? value : rootName(value);

const runtimeReference = (ref) => ref.source === 'expression' || ref.source === 'template' || ref.lookup === 'GetVariableValue' || ref.runtimeName === true;
const lookupTarget = (ref) => {
    const prefix = ref.lookup === 'GetVariableValue' && /^(System|Variable|XmlVariables)\./i.exec(ref.value);
    return prefix ? { value: ref.value.slice(prefix[0].length), namespace: {
        system: 'System', variable: 'Variable', xmlvariables: 'XmlVariables',
    }[prefix[1].toLowerCase()] } : { value: ref.value, namespace: ref.namespace };
};

const readsVariable = (ref) => ref.access === 'read' || ref.access === 'readwrite';
const writesVariable = (ref) => ref.access === 'write' || ref.access === 'readwrite';

// A generic picker does not establish how its activity evaluates computed
// names. Keep the stored location without inventing a destination or input read.
const unresolvedSelection = (path, output) => ({ path,
    code: output ? 'dynamic-output-target' : 'unresolved-variable-selection',
    message: output ? 'Output variable target could not be resolved from this value.'
        : 'DSDebug could not resolve this variable selection.',
});

// Preserve a precise location without interpreting display names, type names,
// schema declarations, comments, or arbitrary literal strings as references.
const readReference = (value, path) => {
    const seen = new Set();
    while (value && typeof value === 'object' && !seen.has(value)) {
        seen.add(value);
        if (!Object.hasOwn(value, 'value')) return null;
        value = value.value;
        path = `${path}.value`;
    }
    return typeof value === 'string' && value.length ? { value, path } : null;
};

const isEmptyReference = (value) => {
    const seen = new Set();
    while (value && typeof value === 'object' && !seen.has(value)) {
        seen.add(value);
        if (Array.isArray(value)) return value.length === 0;
        if (!Object.hasOwn(value, 'value')) return Object.keys(value).every((key) => key === 'type');
        value = value.value;
    }
    return value == null || value === '';
};

const scanCell = (cell, analyses) => {
    const fieldContract = getTraceFieldContracts(cell);
    const expressions = [];
    const references = [];
    const diagnostics = [];
    const context = { id: cell.id, name: label(cell.name) || cell.id, activityName: cell.activityName || '' };
    const seen = new Set();
    const stack = Object.entries(cell)
        .filter(([key]) => !ignoredFields.has(key) && fieldContract(key).active !== false)
        .reverse().map(([key, value]) => ({ value, path: key, property: key,
            access: key === 'variableUpdates' && updateActivities.has(cell.activityName) ? 'unknown' : fieldContract(key).access }));
    while (stack.length) {
        const { value, path, property, access, assignment, parentTarget, textPayload, textType, exit } = stack.pop();
        const referenceContext = parentTarget ? { ...context, parentTarget } : context;
        if (exit) {
            seen.delete(value);
            continue;
        }
        if (typeof value === 'string' && textPayload) {
            const found = (textType === 'String' && evaluatesText(cell.activityName, path) ? findClmTextReferences : findTemplateReferences)(value);
            references.push(...found.references.map((ref) => ({ ...referenceContext, ...ref, path, access: access === 'read' ? 'read' : 'unknown', source: ref.source || 'template' })));
            diagnostics.push(...found.diagnostics.map((issue) => ({ ...context, ...issue, path })));
        }
        const parseField = isOutputXPathField(cell.activityName, path) ? findOutputXPathReferences
            : isConversionVariableField(cell.activityName, path) ? findConversionReferences
                : isUserOutputField(cell.activityName, path) ? findUserOutputReferences
                    : isUserInputField(cell, path) ? findUserInputReferences
                        : isHttpOutputField(cell.activityName, path) ? findHttpOutputReferences
                            : isHttpInputField(cell.activityName, path) ? findHttpInputReferences
                                : isWorkflowKickoffField(cell.activityName, path) ? findWorkflowKickoffReferences
                                    : isWorkflowVariablesField(cell.activityName, path) ? findWorkflowVariableReferences
                                        : isParentUpdateInput(cell.activityName, path) ? findParentUpdateReferences : null;
        if (parseField && (value?.type !== 'Expression' || isHttpHeaderField(cell.activityName, path))) {
            if (isEmptyReference(value)) continue;
            const found = parseField(value, path, cell.activityName);
            if (found) {
                references.push(...found.references.map(ref => ({ ...referenceContext, ...ref,
                    access: fieldContract(property).active === null ? 'unknown' : ref.access,
                })));
                diagnostics.push(...found.diagnostics.map(issue => ({ ...context, ...issue })));
                if (parseField === findHttpOutputReferences || parseField === findHttpInputReferences || parseField === findWorkflowKickoffReferences || parseField === findWorkflowVariableReferences || parseField === findParentUpdateReferences) {
                    // Preserve inspectable extra members without letting an
                    // output selection's role leak into arbitrary metadata.
                    const wrappers = new Set();
                    let wrapper = value, wrapperPath = path;
                    while (wrapper && typeof wrapper === 'object' && !Array.isArray(wrapper) && !wrappers.has(wrapper)) {
                        wrappers.add(wrapper);
                        for (const [key, nested] of Object.entries(wrapper)) if (!['type', 'value'].includes(key))
                            stack.push({ value: nested, path: `${wrapperPath}.${key}`, property, access: 'unknown' });
                        wrapper = wrapper.value;
                        wrapperPath += '.value';
                    }
                    if (parseField === findWorkflowVariableReferences && Array.isArray(value.value)) {
                        for (const [i, entry] of value.value.entries()) {
                            if (!entry || typeof entry !== 'object') continue;
                            for (const [key, nested] of Object.entries(entry)) if (!['type', 'value'].includes(key))
                                stack.push({ value: nested, path: `${path}.value.${i}.${key}`, property, access: 'unknown' });
                        }
                    }
                }
                continue;
            }
        }
        if (!value || typeof value !== 'object' || seen.has(value)) continue;
        seen.add(value);
        // Guard ancestor cycles while keeping distinct field locations when
        // editor state shares the same object for an input and an output.
        stack.push({ value, exit: true });
        if (value.type === 'Expression') {
            const request = expressionRequest(value.value);
            if (!request.code && !request.additionalCode) continue;
            expressions.push(request);
            const found = findExpressionReferences(request, analyses);
            const location = (part) => `${path}.value${typeof value.value === 'string' ? '' : `.${part || 'code'}`}`;
            // Source binding proves the C# operation. The field contract only
            // establishes whether this is a recognized expression location.
            // HTTP's response-encoding control is a dropdown in the catalog,
            // but the runtime also evaluates its imported expression form.
            const httpTextExpression = isHttpInputField(cell.activityName, path) &&
                !isHttpHeaderField(cell.activityName, path) && fieldContract(property).active === true;
            const unknown = (access === 'unknown' && !httpTextExpression) || isWorkflowVariablesField(cell.activityName, path);
            references.push(...found.references.map(({ part, operation, conditional, ...ref }) => ({
                ...referenceContext, ...ref, path: location(part),
                access: unknown ? 'unknown' : ref.access,
                source: 'expression', ...(!unknown && operation ? { operation } : {}),
                ...(!unknown && conditional ? { conditional: true } : {}),
            })));
            diagnostics.push(...found.diagnostics.map(({ part, ...issue }) => ({
                ...context, ...issue, path: location(part),
                ...(unknown && issue.access ? { access: 'unknown',
                    ...(issue.code === 'dynamic-variable' ? { message: 'Variable target could not be resolved.' } : {}),
                } : {}),
            })));
            const target = computedOutputXPathDiagnostic(cell.activityName, path, location()) ||
                computedConversionDiagnostic(cell.activityName, path, location()) ||
                computedUserOutputDiagnostic(cell.activityName, path, location()) ||
                computedWorkflowKickoffDiagnostic(cell.activityName, path, location()) ||
                computedWorkflowVariablesDiagnostic(cell.activityName, path, location()) ||
                (path === property && fieldContract(property).picker
                    ? unresolvedSelection(location(), fieldContract(property).contract.type === 'springcm-variable-create') : null);
            if (target) diagnostics.push({ ...context, ...target });
            continue;
        }
        if (isConditionOperandPath(cell.activityName, path)) {
            if (!isEmptyReference(value)) {
                const found = findConditionReferences(value, path, cell.activityName);
                references.push(...found.references.map(ref => ({ ...referenceContext, ...ref,
                    access: access === 'read' ? 'read' : 'unknown',
                })));
                diagnostics.push(...found.diagnostics.map(issue => ({ ...context, ...issue })));
            }
            continue;
        }
        if (isIteratorField(cell.activityName, path)) {
            if (!isEmptyReference(value)) {
                const found = findIteratorSelectionReferences(value, path);
                references.push(...found.references.map(ref => ({ ...referenceContext, ...ref,
                    access: fieldContract(property).active === null ? 'unknown' : ref.access,
                })));
                diagnostics.push(...found.diagnostics.map(issue => ({ ...context, ...issue })));
            }
            continue;
        }
        if (cell.activityName === 'ForLoopActivity' && ['loopVariable', 'loopMax'].includes(path)) {
            if (!isEmptyReference(value)) {
                const found = findNumberLoopReferences(value, path);
                references.push(...found.references.map(ref => ({ ...referenceContext, ...ref,
                    access: fieldContract(property).active === null ? 'unknown' : ref.access,
                })));
                diagnostics.push(...found.diagnostics.map(issue => ({ ...context, ...issue })));
            }
            continue;
        }
        if (value.type === 'Variable') {
            if (cell.activityName === 'LogActivity' && path === 'message') {
                // The live Log runtime treats a bare typed value as text even
                // when its wrapper says Variable. Qualified names and tags are
                // expanded. Do not borrow chooser semantics from another field.
                const text = readReference(value, path);
                if (text) {
                    const found = findClmTextReferences(text.value);
                    references.push(...found.references.map(ref => ({ ...referenceContext, ...ref, path: text.path,
                        access, source: ref.source || 'template' })));
                    diagnostics.push(...found.diagnostics.map(issue => ({ ...context, ...issue, path: text.path })));
                } else if (!isEmptyReference(value)) {
                    diagnostics.push({ ...context, path, code: 'unsupported-reference', message: 'DSDebug could not identify the value configured in this field.' });
                }
                continue;
            }
            // The live CLM chooser uses an array of typed names when more
            // than one variable is selected (for example, Workflow.variables).
            const entries = Array.isArray(value.value)
                ? value.value.map((item, i) => [item, `${path}.value.${i}`])
                : [[value, path]];
            const assignmentField = isAssignmentField(cell.activityName, path);
            if (assignmentField && !knownSelection(value)) {
                if (!isEmptyReference(value)) diagnostics.push({ ...context, path,
                    code: 'unsupported-assignment-selection',
                    message: 'DSDebug does not recognize the variable selection format in this assignment.',
                });
                continue;
            }
            for (const [item, location] of entries) {
                const selector = Array.isArray(value.value) ? item : item?.value;
                if (!selectionTypes.has(selector?.type) || typeof selector?.value !== 'string') {
                    if (!isEmptyReference(item)) diagnostics.push({ ...context, path: readReference(item, location)?.path || location,
                        code: 'unsupported-reference', message: 'DSDebug could not identify the variable selected in this field.',
                    });
                    continue;
                }
                const ref = readReference(item, location);
                if (ref && !assignmentField && decodeClmText(ref.value).text.includes('<%#')) {
                    diagnostics.push({ ...context, ...unresolvedSelection(ref.path, access === 'write') });
                    continue;
                }
                if (ref) references.push({
                    ...referenceContext, ...ref, access, source: 'variable', assignment,
                    ...(assignmentField ? { runtimeName: true, targetKind: 'path',
                        namespace: value.value.type === 'System' ? 'System' : ['Xml', 'Iterator'].includes(value.value.type) ? 'XmlVariables' : 'Variable',
                    } : item?.type === 'System' || item?.value?.type === 'System' ? { namespace: 'System' } : {}),
                });
                else if (!isEmptyReference(item)) {
                    diagnostics.push({ ...context, path: location, code: 'unsupported-reference', message: 'DSDebug could not identify the variable selected in this field.' });
                }
            }
            continue;
        }
        // Some imported output/input pickers serialize a typed name directly.
        if (path === property && fieldContract(property).picker) {
            const ref = readReference(value, path);
            if (ref) {
                if (!selectionTypes.has(value.type) || typeof value.value !== 'string') {
                    diagnostics.push({ ...context, path: ref.path, code: 'unsupported-reference',
                        message: 'DSDebug could not identify the variable selected in this field.',
                    });
                    continue;
                }
                if (decodeClmText(ref.value).text.includes('<%#')) {
                    diagnostics.push({ ...context, ...unresolvedSelection(ref.path, access === 'write') });
                    continue;
                }
                references.push({ ...context, ...ref, access, source: 'field' });
                continue;
            }
        }
        const updateRow = updateActivities.has(cell.activityName) && Array.isArray(cell.variableUpdates?.value) &&
            /^variableUpdates\.value\.\d+$/.test(path) && !Array.isArray(value);
        for (const [key, nested] of Object.entries(value).reverse()) {
            // A condition group evaluates its children. Stored operands on the
            // group itself are ignored in both Rule and Decision. Unary leaves
            // still evaluate a stored right operand, as the live probes show.
            if (isConditionGroupPath(cell.activityName, path) && Array.isArray(value.conditions) &&
                ['leftOperand', 'rightOperand'].includes(key)) continue;
            if (updateRow && key === 'variableToConfigure' &&
                cell.activityName === 'UpdateParentVariableActivity') {
                // A parent workflow declaration is a different namespace.
                continue;
            }
            const target = updateRow && key === 'variableToConfigure';
            const input = updateRow && key === 'variableValue';
            const inheritsRole = target || input || isTraceValueChild(fieldContract(property).contract?.type, path.slice(property.length + 1), value, key);
            const nextAccess = fieldContract(property).active === null ? 'unknown' : target ? 'write' : input ? 'read' : inheritsRole ? access : 'unknown';
            const parent = updateRow && key === 'variableValue' && cell.activityName === 'UpdateParentVariableActivity'
                ? value.variableToConfigure?.value : null;
            const parentVariable = parent && readReference(parent.variable, '')?.value;
            stack.push({
                value: nested, path: `${path}.${key}`, property, access: nextAccess,
                assignment: target ? cell.activityName === 'UpdateVariableFromCSVActivity'
                    ? { type: 'CsvField', value: value.variableValue } : value.variableValue === undefined ? { type: 'UnsetAssignment' } : value.variableValue : inheritsRole ? assignment : undefined,
                parentTarget: parentVariable ? { variable: parentVariable, workflow: label(parent.name) } : inheritsRole ? parentTarget : undefined,
                textPayload: key === 'value' || (Array.isArray(value) && textPayload),
                textType: value.type,
            });
        }
    }
    return { references, diagnostics, expressions };
};

const assignmentPreview = (assignment, secret, context) => {
    if (secret) return { kind: 'redacted', preview: 'Hidden (secret variable)' };
    if (assignment?.type === 'CsvField') {
        if (assignment.value === undefined) return { kind: 'unset', preview: 'No CSV field configured' };
        const field = assignmentPreview(assignment.value, false);
        return { kind: 'csv', preview: field.kind === 'literal' ? `CSV field ${field.preview}`
            : field.kind === 'expression' ? 'CSV field from expression'
                : field.kind === 'variable' ? `CSV field from ${readReference(assignment.value, '')?.value || 'an unresolved variable'}`
                    : field.kind === 'template' ? 'CSV field containing merge tags' : 'CSV field unresolved' };
    }
    if (assignment?.type === 'UnsetAssignment') return { kind: 'unset', preview: 'No value configured' };
    if (assignment === undefined) return { kind: 'output', preview: 'Step output' };
    if (assignment?.type === 'Expression') return { kind: 'expression', preview: 'Expression result' };
    if (assignment?.type === 'Variable') {
        if (context?.activityName === 'UpdateVariableActivity' && !knownSelection(assignment))
            return { kind: 'unresolved', preview: 'Variable selection unresolved' };
        return { kind: 'variable', preview: `Selected variable: ${readReference(assignment, '')?.value || 'unresolved'}` };
    }
    let value = assignment;
    const seen = new Set();
    while (value && typeof value === 'object' && Object.hasOwn(value, 'value') && !seen.has(value)) {
        seen.add(value);
        value = value.value;
    }
    if (value === null || ['string', 'boolean', 'number'].includes(typeof value)) {
        if (typeof value === 'string') {
            const tags = context?.activityName === 'UpdateVariableActivity' && assignment?.type === 'String'
                ? findClmTextReferences(value) : findTemplateReferences(value);
            if (tags.references.length || tags.diagnostics.length) {
                if (tags.references[0]?.source === 'text') return { kind: 'lookup', preview: `Value from ${value}` };
                if (tags.diagnostics.some(issue => issue.code === 'missing-text-target'))
                    return { kind: 'unresolved', preview: 'Variable lookup unresolved' };
                return { kind: 'template', preview: 'Text with CLM merge tags' };
            }
        }
        const text = JSON.stringify(value);
        return { kind: 'literal', preview: text.length > 240 ? `${text.slice(0, 240)}…` : text };
    }
    return { kind: 'structured', preview: 'Structured value (inspect step for details)' };
};

const summarize = (references) => ({
    references: references.length,
    steps: new Set(references.map((ref) => ref.id)).size,
    reads: references.filter(readsVariable).length,
    writes: references.filter(writesVariable).length,
    unknown: references.filter((ref) => ref.access === 'unknown').length,
});

/**
 * Static index of stored configuration and compiler-proven source references.
 * Never mutates workflow cells or evaluates expressions.
 */
export const buildVariableTraceIndex = (data, analyses, nameKeys = new Map()) => {
    const expressions = new Map();
    const cells = list(data?.cells).filter((cell) => cell && typeof cell === 'object');
    const nodes = cells.filter((cell) => activityTypes.has(cell.type));
    const starts = nodes.filter((cell) => cell.activityName === 'StartActivity');
    const declarations = starts.flatMap((cell) => list(cell.definedVariables?.value)
        .map((declaration, i) => ({ declaration, cell, path: `definedVariables.value.${i}.value.path` })));
    const variablesByName = new Map();
    const systemVariablesByName = new Map();
    const diagnostics = [];
    const systemDiagnostics = new Set();
    const iteratorBindings = [];
    for (const { declaration, cell, path } of declarations) {
        const name = declaration?.value?.name;
        if (typeof name !== 'string' || !name) continue;
        const declarationContext = {
            id: cell.id, name: label(cell.name) || cell.id, activityName: cell.activityName,
            path: path.replace(/\.path$/, '.name'), variables: [name],
        };
        const metadata = describeClmVariable(declaration);
        const registry = metadata.type === 'System' ? systemVariablesByName : variablesByName;
        if (registry.has(name)) {
            const issue = { ...declarationContext, code: 'duplicate-declaration', message: `Variable '${name}' is declared more than once.` };
            diagnostics.push(issue);
            if (registry === systemVariablesByName) systemDiagnostics.add(issue);
            continue;
        }
        registry.set(name, {
            name, declared: true,
            ...metadata,
            secret: declaration.value.isSecret === true,
            references: [],
        });
        if (!knownClmVariableTypes.has(metadata.type)) {
            diagnostics.push({ ...declarationContext, code: 'unknown-variable-type', message: `DSDebug does not recognize the type '${metadata.type}' of variable '${name}'.` });
        }
        if (metadata.type === 'Iterator') {
            iteratorBindings.push({
                id: cell.id, name: label(cell.name) || cell.id, activityName: cell.activityName,
                path, value: declaration.value.path, viaIterator: name, access: 'unknown', source: 'iterator-source',
                runtimeName: true, namespace: 'XmlVariables', targetKind: 'path',
            });
        }
    }
    // System tags and workflow variables have different namespaces, even when
    // their names match. Keep separate registries until display names are chosen.
    const declaredNames = new Set(variablesByName.keys());
    const systemDeclaredNames = new Set(systemVariablesByName.keys());
    const declarationReferences = new Map();
    for (const binding of iteratorBindings) {
        const variable = variablesByName.get(binding.viaIterator);
        if (typeof binding.value !== 'string' || !binding.value) {
            variable.iteratorSource = { path: '', variable: null, declared: false };
            diagnostics.push({ id: binding.id, name: binding.name, activityName: binding.activityName, path: binding.path, variables: [variable.name], code: 'missing-iterator-source', message: `Iterator '${variable.name}' has no source path.` });
            continue;
        }
        // Resolve source names with the runtime comparer below. Until its keys
        // arrive, an imported case or Unicode variant is not an undeclared name.
        variable.iteratorSource = { path: binding.value, variable: null, declared: false };
        if (!declarationReferences.has(binding.id)) declarationReferences.set(binding.id, []);
        declarationReferences.get(binding.id).push(binding);
    }
    const references = [];
    const expressionLocations = new WeakMap();
    const scannedCells = nodes.map(cell => [cell, scanCell(cell, analyses)]);
    const nameRequests = new Set();
    for (const [cell, scanned] of scannedCells) {
        for (const ref of [...scanned.references, ...(declarationReferences.get(cell.id) || [])].filter(runtimeReference)) {
            nameRequests.add(referenceName(ref, lookupTarget(ref).value));
            if (Object.hasOwn(ref, 'xmlResultLookup')) nameRequests.add(ref.xmlResultLookup);
        }
    }
    if (nameRequests.size) {
        for (const name of [...declaredNames, ...systemDeclaredNames]) nameRequests.add(name);
    }
    const nameGroups = new Map([variablesByName, systemVariablesByName].map(registry => {
        const groups = new Map();
        for (const name of registry.keys()) {
            if (!nameKeys.has(name)) continue;
            const key = nameKeys.get(name);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(name);
        }
        return [registry, groups];
    }));
    const matchingNames = (registry, name, runtime) => runtime && nameKeys.has(name)
        ? nameGroups.get(registry).get(nameKeys.get(name)) || []
        : registry.has(name) ? [name] : [];
    const namesPending = [...nameRequests].some(name => !nameKeys.has(name));
    for (const [cell, scanned] of scannedCells) {
        for (const request of scanned.expressions) expressions.set(expressionKey(request), request);
        diagnostics.push(...scanned.diagnostics);
        for (const original of [...scanned.references, ...(declarationReferences.get(cell.id) || [])]) {
            let ref = original;
            const runtime = runtimeReference(ref);
            if (runtime && namesPending) {
                diagnostics.push({ id: ref.id, name: ref.name, activityName: ref.activityName, path: ref.path,
                    offset: ref.offset, line: ref.line, column: ref.column, code: 'name-matching-pending',
                    message: 'Variable name matching is pending.' });
                continue;
            }
            if (Object.hasOwn(ref, 'xmlResultLookup')) {
                const selected = matchingNames(variablesByName, ref.value, runtime);
                if (selected.length === 1 && variablesByName.get(selected[0]).serializedType === 'Xml') {
                    const value = ref.xmlResultLookup;
                    if (!value) {
                        diagnostics.push({ id: ref.id, name: ref.name, activityName: ref.activityName, path: ref.path,
                            variables: selected, code: 'unsupported-output-selection',
                            message: 'DSDebug could not resolve this output variable selection.',
                        });
                        continue;
                    }
                    if (value !== ref.value) ref = { ...ref, value, sourceValue: ref.sourceValue ?? ref.value };
                }
            }
            const target = lookupTarget(ref);
            const sourceName = referenceName(ref, target.value);
            const localNames = matchingNames(variablesByName, sourceName, runtime);
            const systemNames = matchingNames(systemVariablesByName, sourceName, runtime);
            const declaredSystem = (!target.namespace || target.namespace === 'Unqualified') && ref.targetKind !== 'key' &&
                systemNames.some(name => systemDeclaredNames.has(name)) && !localNames.some(name => declaredNames.has(name));
            const system = target.namespace === 'System' || declaredSystem;
            const registry = system ? systemVariablesByName : variablesByName;
            const matches = system ? systemNames : localNames;
            if (target.namespace === 'Unqualified' && !matches.some(name => (system ? systemDeclaredNames : declaredNames).has(name))) {
                diagnostics.push({ id: ref.id, name: ref.name, activityName: ref.activityName, path: ref.path,
                    offset: ref.offset, line: ref.line, column: ref.column, code: 'unresolved-merge-tag',
                    message: `The unqualified merge tag '${ref.value}' does not match a declared variable.` });
                continue;
            }
            if (matches.length > 1) {
                const issue = { id: ref.id, name: ref.name, activityName: ref.activityName, path: ref.path,
                    offset: ref.offset, line: ref.line, column: ref.column, variables: [...matches, ...(ref.viaIterator ? [ref.viaIterator] : [])],
                    code: 'ambiguous-variable-name', message: `The name '${sourceName}' matches multiple declarations: ${matches.join(', ')}.` };
                diagnostics.push(issue);
                if (system) systemDiagnostics.add(issue);
                continue;
            }
            const name = matches[0] ?? sourceName;
            const value = name + target.value.slice(sourceName.length);
            if (ref.source === 'iterator-source') {
                const iterator = variablesByName.get(ref.viaIterator);
                iterator.iteratorSource = { path: ref.value, variable: name, declared: declaredNames.has(name) };
                if (!declaredNames.has(name)) diagnostics.push({
                    id: ref.id, name: ref.name, activityName: ref.activityName, path: ref.path,
                    variables: [ref.viaIterator, name], code: 'undeclared-iterator-source',
                    message: `Iterator '${ref.viaIterator}' points to undeclared variable '${name}'.`,
                });
            }
            if (!registry.has(name)) {
                const caret = ref.namespace === 'Caret' || /^\^[\p{L}\p{N}_]+$/u.test(name);
                registry.set(name, {
                    name, declared: false,
                    type: caret ? 'Runtime' : system ? 'System' : 'Unknown',
                    origin: caret ? 'runtime' : system ? 'system' : 'undeclared',
                    secret: false, references: [],
                });
                if (nameKeys.has(name)) {
                    const groups = nameGroups.get(registry);
                    const key = nameKeys.get(name);
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key).push(name);
                }
            }
            const variable = registry.get(name);
            if (ref.requiredStorage === 'xml' && variable.declared && !['Xml', 'User', 'Iterator', 'IdList'].includes(variable.serializedType)) {
                diagnostics.push({ id: ref.id, name: ref.name, activityName: ref.activityName,
                    ...unresolvedParentUpdateInput(ref.path), variables: [name] });
                continue;
            }
            const { assignment, ...evidence } = ref;
            const reference = {
                ...evidence, value, variable: name,
                ...(ref.value !== value ? { sourceValue: ref.sourceValue ?? ref.value } : {}),
                ...(writesVariable(ref) ? { assignment: assignmentPreview(assignment, variable.secret, ref) } : {}),
            };
            if (ref.source === 'expression') {
                // A single alias use can originate from both a getter and an
                // indexer. Merge only after resolving their variable identities;
                // a dotted key or system lookup may belong to different variables.
                if (!expressionLocations.has(variable)) expressionLocations.set(variable, new Map());
                const locations = expressionLocations.get(variable);
                const key = JSON.stringify([ref.id, ref.path, ref.offset, value, ref.access, ref.operation]);
                const existing = locations.get(key);
                if (existing) {
                    if (existing.targetKind !== reference.targetKind) existing.targetKind = 'mixed';
                    if (existing.lookup !== reference.lookup) delete existing.lookup;
                    if (reference.conditional) existing.conditional = true;
                    continue;
                }
                locations.set(key, reference);
            }
            references.push(reference);
            variable.references.push(reference);
        }
    }
    // Detect cycles only after resolving each source's identity. Case and
    // Unicode variants can join the same chain; unresolved sources cannot.
    const checked = new Set();
    const bindingsByName = new Map(iteratorBindings.map(binding => [binding.viaIterator, binding]));
    for (const { viaIterator } of iteratorBindings) {
        const chain = new Set();
        let current = viaIterator;
        while (current && !checked.has(current)) {
            if (chain.has(current)) {
                const binding = bindingsByName.get(current);
                diagnostics.push({ id: binding.id, name: binding.name, activityName: binding.activityName, path: binding.path,
                    variables: [...chain], code: 'iterator-cycle', message: `Iterator source paths form a cycle involving '${current}'.` });
                break;
            }
            chain.add(current);
            current = variablesByName.get(current)?.iteratorSource?.variable;
        }
        for (const name of chain) checked.add(name);
    }
    const systemDisplayNames = new Map();
    for (const [sourceName, variable] of systemVariablesByName) {
        let name = variable.declared ? sourceName : `System.${sourceName}`;
        // Preserve even imported names that already contain namespace prefixes.
        // A display-label collision must never merge two variable identities.
        while (variablesByName.has(name)) name = `${name} (System)`;
        systemDisplayNames.set(sourceName, name);
        variable.name = name;
        for (const ref of variable.references) {
            ref.variable = name;
            const value = name + ref.value.slice(sourceName.length);
            if (value !== ref.value && ref.sourceValue === undefined) ref.sourceValue = ref.value;
            ref.value = value;
        }
        variablesByName.set(name, variable);
    }
    for (const issue of systemDiagnostics) issue.variables = issue.variables.map(name => systemDisplayNames.get(name) || name);
    const variables = [...variablesByName.values()]
        .map((variable) => ({
            ...variable,
            usedByIterators: [...new Set(variable.references.filter((ref) => ref.source === 'iterator-source').map((ref) => ref.viaIterator))],
            summary: summarize(variable.references),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const nodeIds = new Set(nodes.map((node) => node.id));
    const links = cells.filter((cell) => cell.type === 'springcm.Link' &&
        nodeIds.has(cell.source?.id) && nodeIds.has(cell.target?.id))
        .map((cell) => ({ id: cell.id, source: cell.source.id, target: cell.target.id }));
    return { variables, references, diagnostics, expressions: [...expressions.values()], nameRequests: [...nameRequests], nodeIds: [...nodeIds], links };
};

const reachable = (seeds, adjacency) => {
    const visited = new Set(seeds);
    const queue = [...seeds];
    for (let i = 0; i < queue.length; i++) {
        for (const next of adjacency.get(queue[i]) || []) {
            if (!visited.has(next)) { visited.add(next); queue.push(next); }
        }
    }
    return visited;
};

/** Possible connecting workflow routes, not runtime value propagation. */
export const getTraceRoutes = (index, matchingIds) => {
    const forward = new Map();
    const backward = new Map();
    for (const link of index.links) {
        if (!forward.has(link.source)) forward.set(link.source, []);
        if (!backward.has(link.target)) backward.set(link.target, []);
        forward.get(link.source).push(link.target);
        backward.get(link.target).push(link.source);
    }
    const from = reachable(matchingIds, forward);
    const to = reachable(matchingIds, backward);
    const links = index.links.filter((link) => from.has(link.source) && to.has(link.target));
    return {
        nodeIds: [...new Set([...matchingIds, ...links.flatMap((link) => [link.source, link.target])])],
        edgeIds: links.map((link) => link.id),
    };
};

export const traceVariable = (index, name, { access = 'all', path = '' } = {}) => {
    const variable = index.variables.find((item) => item.name === name);
    if (!variable) return null;
    const relatedNames = new Set([name]);
    let source = variable.iteratorSource?.variable;
    while (source && !relatedNames.has(source)) {
        relatedNames.add(source);
        source = index.variables.find((item) => item.name === source)?.iteratorSource?.variable;
    }
    const references = variable.references.filter((ref) =>
        (access === 'all' || ref.access === access ||
            (['read', 'write'].includes(access) && ref.access === 'readwrite')) &&
        // Replacing/reading the whole XML value also affects a selected child.
        (!path || matchesPath(ref.value, path) || matchesPath(path, ref.value)));
    const grouped = new Map();
    for (const ref of references) {
        if (!grouped.has(ref.id)) grouped.set(ref.id, { id: ref.id, name: ref.name, activityName: ref.activityName, references: [] });
        grouped.get(ref.id).references.push(ref);
    }
    const steps = [...grouped.values()].map((step) => {
        const reads = step.references.some(readsVariable);
        const writes = step.references.some(writesVariable);
        return {
            ...step,
            access: reads && writes ? 'readwrite' : writes ? 'write' : reads ? 'read' : 'unknown',
            hasUnknownAccess: step.references.some((ref) => ref.access === 'unknown'),
        };
    });
    return {
        version: 1,
        filters: { access, path },
        variable: Object.fromEntries(Object.entries(variable).filter(([key]) => !['references', 'summary'].includes(key))),
        summary: summarize(references),
        references, steps,
        routes: getTraceRoutes(index, steps.map((step) => step.id)),
        // A computed or unreadable target cannot be safely attributed to a
        // variable. Keep those concrete unresolved lookups visible in any trace.
        diagnostics: index.diagnostics.filter((issue) => !issue.variables || issue.variables.some((variable) => relatedNames.has(variable))),
        limitations: 'Configured references and graph connections only; these counts do not establish runtime execution or value propagation. Unresolved targets and accesses remain separate from proven reads and writes.',
    };
};

export const projectVariableTrace = (nodes, edges, trace) => {
    if (!trace) return { nodes, edges };
    const matches = new Map(trace.steps.map((step) => [step.id, step.access]));
    const unknowns = new Set(trace.steps.filter((step) => step.hasUnknownAccess).map((step) => step.id));
    const routeNodes = new Set(trace.routes.nodeIds);
    const routeEdges = new Set(trace.routes.edgeIds);
    return {
        nodes: nodes.map((node) => ({
            ...node,
            className: [node.className, matches.has(node.id) ? `variable-trace-${matches.get(node.id)}` : routeNodes.has(node.id) ? 'variable-trace-context' : 'variable-trace-muted',
                unknowns.has(node.id) && 'variable-trace-has-unknown'].filter(Boolean).join(' '),
        })),
        edges: edges.map((edge) => ({
            ...edge,
            data: { ...edge.data, traceMuted: !routeEdges.has(edge.id) },
            className: routeEdges.has(edge.id) ? 'variable-trace-route' : 'variable-trace-muted',
            style: { ...edge.style, ...(routeEdges.has(edge.id) ? { stroke: '#64748b', strokeWidth: 2.5 } : {}) },
        })),
    };
};
