import { evaluateClmFieldVisibility, getClmActivityContract } from './clmEditorContracts.js';

const recipientFields = new Set([
    'recipient', 'recipientType', 'firstName', 'lastName', 'templateRole', 'signingOrder',
    'recipientAuthenticationType', 'recipientAuthenticationPhoneNumber',
    'recipientAuthenticationAccessCode', 'allowRecipientToProvidePhoneNumber',
    'host', 'hostFirstName', 'hostLastName',
]);

// Follow the serialized value paths used by the corresponding CLM controls.
// Extra object members remain inspectable, but cannot borrow their parent's role.
export const isTraceValueChild = (control, path, value, key) => {
    if (key === 'value' || (Array.isArray(value) && /^\d+$/.test(key))) return true;
    if (control === 'springcm-condition' && /^value(?:\.conditions\.\d+)*$/.test(path))
        return ['conditions', 'leftOperand', 'rightOperand'].includes(key);
    if (control === 'springcm-decisions') {
        if (path === 'value') return key === 'decisions';
        if (/^value\.decisions\.\d+$/.test(path)) return key === 'condition';
        if (/^value\.decisions\.\d+\.condition(?:\.conditions\.\d+)*$/.test(path))
            return ['conditions', 'leftOperand', 'rightOperand'].includes(key);
    }
    if (/^value\.\d+$/.test(path)) {
        if (control === 'springcm-input-update') return ['inputName', 'inputValue'].includes(key);
        if (control === 'springcm-metadata-update') return ['metadataToConfigure', 'variableValue'].includes(key);
    }
    if (/^value\.\d+\.value$/.test(path)) {
        if (control === 'springcm-esignature-document-modal') return ['document', 'esignatureTemplates'].includes(key);
        if (control === 'springcm-esignature-participant-modal') return recipientFields.has(key);
    }
    return false;
};

export const getTraceFieldContracts = (cell) => {
    const props = getClmActivityContract(cell.activityName)?.props || {};
    const visibility = evaluateClmFieldVisibility(cell);
    return (property) => {
        const contract = Object.hasOwn(props, property) ? props[property] : null;
        const active = visibility.active(property);
        let access = 'unknown';
        const picker = ['springcm-variable-create', 'springcm-variable-chooser'].includes(contract?.type);
        if (contract?.type === 'springcm-variable-create') access = 'write';
        else if (contract && !contract.attrs?.class?.includes('no-variable-drop') && (
            (contract.expression === true || contract.expression === 'true') || new Set([
                'springcm-variable-chooser', 'springcm-input', 'springcm-redactor',
                'springcm-document-modal', 'springcm-folder-modal',
                'springcm-participant-chooser-with-default', 'springcm-participant-modal',
                'springcm-participant-modal-no-contacts', 'springcm-participant-modal-no-groups',
                'springcm-participant-modal-no-contacts-no-groups', 'springcm-groups-modal',
                'springcm-esignature-document-modal', 'springcm-esignature-participant-modal',
                'springcm-esignature-template-chooser', 'springcm-condition', 'springcm-decisions',
                'springcm-input-update', 'springcm-metadata-update', 'springcm-string-collection',
                'springcm-variable-update', 'springcm-parent-variable-update',
            ]).has(contract.type)
        )) access = 'read';
        // The catalog proves these are loop bindings, but does not establish
        // which values CLM reads or changes while advancing the loop.
        const binding = (cell.activityName === 'ForLoopActivity' && property === 'loopVariable') ||
            (cell.activityName === 'XPathForEachLoopActivity' && property === 'xmlIterator');
        if (binding || active === null) access = 'unknown';
        return { active, access, picker, binding, contract };
    };
};
