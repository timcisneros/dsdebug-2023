export const baseConditionOperators = [
    'equals',
    'notequals',
    'containsdata',
    'doesnotcontaindata',
    'gt',
    'gtoet',
    'lt',
    'ltoet',
    'in',
    'notin',
    'contains',
    'notcontains',
];

const stringConditionOperators = [
    'beginswith',
    'doesnotbeginwith',
    'endswith',
    'doesnotendwith',
];

export const getAllowedConditionOperatorValues = (leftOperand) => {
    const type =
        leftOperand?.type === 'Variable'
            ? leftOperand.value?.type
            : leftOperand?.type;
    if (type === 'Xml') {
        return [
            ...baseConditionOperators,
            ...stringConditionOperators,
            'lastxdays',
        ];
    }
    if (type === 'String') {
        return [
            ...baseConditionOperators,
            ...stringConditionOperators,
        ];
    }
    if (type === 'Date') {
        return [...baseConditionOperators, 'lastxdays'];
    }
    return baseConditionOperators;
};

const withoutLogicalOperator = (item) => {
    if (!item || typeof item !== 'object') return item;
    const { logicalOperator, ...remaining } = item;
    return remaining;
};

export const appendConditionItem = (conditions, item) => {
    const current = Array.isArray(conditions)
        ? conditions
        : [];
    if (current.length === 0) return [item];
    return [
        ...current.slice(0, -1),
        {
            ...current.at(-1),
            logicalOperator:
                current.at(-1)?.logicalOperator || 'and',
        },
        item,
    ];
};

export const removeConditionItem = (conditions, index) => {
    const next = (Array.isArray(conditions)
        ? conditions
        : []
    ).filter((_, itemIndex) => itemIndex !== index);
    if (next.length > 0) {
        next[next.length - 1] = withoutLogicalOperator(
            next[next.length - 1]
        );
    }
    return next;
};

const unaryOperators = new Set([
    'containsdata',
    'doesnotcontaindata',
]);

const hasOperandValue = (operand) => {
    if (!operand || typeof operand !== 'object') return false;
    if (operand.type === 'Expression') {
        return Boolean(operand.value?.code?.trim());
    }
    const value =
        operand.type === 'Variable'
            ? operand.value?.value
            : operand.value;
    return String(value ?? '').trim().length > 0;
};

export const validateConditionGroup = (group, path = 'Condition') => {
    const conditions = Array.isArray(group?.conditions)
        ? group.conditions
        : [];
    if (conditions.length === 0) {
        return [`${path} requires at least one condition.`];
    }
    const errors = [];
    conditions.forEach((condition, index) => {
        const conditionPath = `${path} ${index + 1}`;
        if (Array.isArray(condition?.conditions)) {
            errors.push(
                ...validateConditionGroup(condition, conditionPath)
            );
            return;
        }
        if (!hasOperandValue(condition?.leftOperand)) {
            errors.push(`${conditionPath}: left operand is required.`);
        }
        if (!condition?.comparisonOperator) {
            errors.push(
                `${conditionPath}: comparison operator is required.`
            );
        } else if (
            !getAllowedConditionOperatorValues(
                condition.leftOperand
            ).includes(condition.comparisonOperator)
        ) {
            errors.push(
                `${conditionPath}: comparison operator is not valid for the left operand.`
            );
        }
        if (
            condition?.comparisonOperator &&
            !unaryOperators.has(condition.comparisonOperator) &&
            !hasOperandValue(condition.rightOperand)
        ) {
            errors.push(`${conditionPath}: right operand is required.`);
        }
        if (
            index < conditions.length - 1 &&
            !['and', 'or'].includes(condition.logicalOperator)
        ) {
            errors.push(
                `${conditionPath}: logical operator is required.`
            );
        }
    });
    return errors;
};

export const validateDecisions = (value) => {
    const decisions = Array.isArray(value?.decisions)
        ? value.decisions
        : [];
    const errors = [];
    decisions.forEach((decision, index) => {
        if (!String(decision?.output?.value?.name ?? '').trim()) {
            errors.push(
                `Decision ${index + 1}: output name is required.`
            );
        }
        errors.push(
            ...validateConditionGroup(
                decision?.condition,
                `Decision ${index + 1} condition`
            )
        );
    });
    if (!String(value?.elseOutput?.value?.name ?? '').trim()) {
        errors.push('Else output name is required.');
    }
    return errors;
};
