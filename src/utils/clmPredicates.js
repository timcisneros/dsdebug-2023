// CLM's Inspector evaluates serialized selector objects, not expression results.
// The live rule and operator observations are in clm-field-predicates.json.
export const unknownClmValue = Symbol('unresolved CLM field');

const primitiveNames = new Set([
    'customEqObject', 'customNotEqObject', 'customObjectMatchesTypeAndValue',
    'customObjectValueExists', 'customObjectValueChanged',
]);
const all = (values) => values.includes(false) ? false : values.includes(null) ? null : true;
const any = (values) => values.includes(true) ? true : values.includes(null) ? null : false;
const negate = (value) => value === null ? null : !value;
const serializedSelector = (value) => JSON.stringify(value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'ismodified')) : value);

const compare = (operator, actual, expected) => {
    if (actual === unknownClmValue) return null;
    switch (operator) {
        case 'customEqObject':
        case 'customNotEqObject': {
            // CLM ignores its own transient modification flag. Keep all other
            // members and their order, without deleting anything from the export.
            const equal = serializedSelector(actual) === JSON.stringify(expected);
            return operator === 'customEqObject' ? equal : !equal;
        }
        case 'customObjectMatchesTypeAndValue':
            return actual != null && actual.type === expected?.type && actual.value === expected?.value;
        case 'customObjectValueExists':
            return actual != null && !(typeof actual === 'object' && (
                actual.value === undefined || actual.value === null || actual.value === '' ||
                Array.isArray(actual.value) && actual.value.length === 0));
        case 'customObjectValueChanged': return Boolean(actual?.ismodified);
        default: return null;
    }
};

export const evaluateClmPredicateWithLookup = (predicate, getProperty) => {
    if (!predicate || typeof predicate !== 'object' || Array.isArray(predicate)) return null;
    const entries = Object.entries(predicate).filter(([key]) => !['otherwise', 'dependencies', 'action'].includes(key));
    if (!entries.length) return null;
    try {
        // The Inspector uses the last primitive/property entry. Conjunctions
        // and disjunctions are expressed explicitly with and/or in the catalog.
        if (entries.some(([key]) => primitiveNames.has(key))) {
            let result = false;
            for (const [operator, operands] of entries) {
                if (!primitiveNames.has(operator) || !operands || typeof operands !== 'object') return null;
                result = false;
                for (const [property, expected] of Object.entries(operands)) result = compare(operator, getProperty(property), expected);
            }
            return result;
        }
        let result = null;
        for (const [operator, operands] of entries) {
            if (operator === 'not') result = negate(evaluateClmPredicateWithLookup(operands, getProperty));
            else if (['and', 'or', 'nor'].includes(operator)) {
                const rules = Array.isArray(operands) ? operands : operands && typeof operands === 'object' ? Object.values(operands) : [];
                const values = rules.map((rule) => evaluateClmPredicateWithLookup(rule, getProperty));
                result = operator === 'and' ? all(values) : operator === 'or' ? any(values) : negate(any(values));
            } else return null;
        }
        return result;
    } catch {
        // A cyclic/nonserializable import or an unknown rule cannot prove a
        // field active or inactive. No arbitrary selector code is evaluated.
        return null;
    }
};

export const evaluateClmPredicate = (predicate, node) => evaluateClmPredicateWithLookup(predicate,
    (path) => path.split('/').reduce((value, key) => value?.[key], node?.data));
