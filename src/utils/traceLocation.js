import { displayNameMapping } from '../components/NodeSettingsPanel/InputData.js';

// Use the same CLM labels as the step editor, including the captured overrides.
const fieldLabels = new Map(Object.entries(displayNameMapping).map(([activity, fields]) => [
    activity, new Map(fields.filter((field) => field.config.displayName)
        .map((field) => [field.path.split('.')[1], field.config.displayName])),
]));

const humanize = (property) => property
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (letter) => letter.toUpperCase());

const nestedLabels = new Map([
    ['variableToConfigure', 'Variable'],
    ['inputName', 'Target Identifier'],
    ['inputValue', 'Value'],
    ['leftOperand', 'Left operand'],
    ['rightOperand', 'Right operand'],
    ['code', 'Expression'],
    ['additionalCode', 'System Function(s)'],
]);

export const formatTraceLocation = ({ activityName, path, source, line, column }) => {
    if (typeof path !== 'string' || !path) return '';
    const [property, ...parts] = path.split('.');
    const labels = [fieldLabels.get(activityName)?.get(property) ||
        fieldLabels.get('default')?.get(property) ||
        (property === 'definedVariables' ? 'Variables' : humanize(property))];

    for (const part of parts) {
        if (part === 'value') continue;
        // CLM lists are displayed in order; use one-based positions, including nested lists.
        if (/^\d+$/.test(part)) {
            labels[labels.length - 1] += ` [${Number(part) + 1}]`;
        } else if (part === 'variableValue') {
            labels.push(property === 'metadata' || activityName === 'UpdateParentVariableActivity'
                ? 'New Variable Value' : 'Value');
        } else if (property === 'definedVariables' && part === 'path') {
            labels.push('Source path');
        } else {
            labels.push(nestedLabels.get(part) || humanize(part));
        }
    }
    if (source === 'expression' && !['code', 'additionalCode'].includes(parts.at(-1))) {
        labels.push('Expression');
    }
    const position = line ? ` · Line ${line}${column ? `, column ${column}` : ''}` : '';
    return labels.join(' › ') + position;
};
