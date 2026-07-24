export const getVariableDisplayType = (variable) =>
    variable?.value?.displayType;

export const isAllowedOutputVariable = (variable, control) =>
    control.variableTypes.includes(getVariableDisplayType(variable));

export const createVariableReference = (variable) => ({
    type: variable.type,
    value: variable.value.name,
});

export const createVariableDefinition = (
    variableTemplate,
    name,
    displayType
) => ({
    ...structuredClone(variableTemplate),
    value: {
        ...structuredClone(variableTemplate.value),
        name,
        displayName: name,
        displayType,
    },
});
