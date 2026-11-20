// Name extraction observed in Decision, conversion and user output fields.
// The passes are ordered, not a repeated prefix removal. Direct text has an
// additional Variable pass before the typed-value and destination passes.
export const normalizeResultVariableName = (name, type) => {
    if (['System', 'Content'].includes(type)) return `${type}.${name}`;
    if (!type) name = name.replace(/^Variable\./i, '');
    if (!['Xml', 'Iterator', 'IdList'].includes(type)) name = name.replace(/^XmlVariables\./i, '');
    return name.replace(/^Variable\./i, '');
};

// Conversion's XML destination path extracts a name from the original
// selection. It cannot be implemented by stripping the already extracted
// ordinary destination name: scalar and XML selections take different passes.
export const normalizeXmlResultVariableName = (name, type) => {
    if (['System', 'Content'].includes(type)) return `${type}.${name}`;
    if (!['Xml', 'Iterator', 'IdList'].includes(type)) {
        if (!type) name = name.replace(/^Variable\./i, '');
        name = name.replace(/^XmlVariables\./i, '');
    }
    return name.replace(/^XmlVariables\./i, '').replace(/^Variable\./i, '');
};
