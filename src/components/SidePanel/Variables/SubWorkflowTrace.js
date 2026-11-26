import { useMemo } from 'react';
import { useWorkflowRelationships } from '../../../contexts/WorkflowRelationshipContext';
import { getSubWorkflowTrace } from '../../../utils/subWorkflowTrace';
import { workflowLabel, workflowStepLabel } from '../../../utils/workflowRelationships';

const labels = {
    variables: 'Variables',
    parameterVariableName: 'Kickoff Variable',
    update: 'Update Parent Variable',
    output: 'Set Workflow Output',
};

export default function SubWorkflowTrace({ trace }) {
    const workspace = useWorkflowRelationships();
    const relationships = workspace?.relationships;
    const documentId = workspace?.documentId;
    const links = useMemo(
        () => relationships ? getSubWorkflowTrace(relationships, documentId, trace) : [],
        [relationships, documentId, trace]
    );
    if (!links.length) return null;
    return (
        <details className="variable-trace-related">
            <summary>Sub-workflow references ({links.length})</summary>
            <p className="variable-trace-type">Configured transfers using local exports. CLM versions are unverified.</p>
            <ul>
                {links.map((link) => {
                    const { call, direction, kind, path, stepId, variableName } = link;
                    const destination = direction === 'child' ? call.target :
                        relationships.documentsById.get(call.documentId);
                    const label = kind === 'input' ? labels[link.field] : labels[kind];
                    const details = kind === 'input' ? `${link.sourceName} → ${link.targetName}` :
                        kind === 'update' ? link.targetName : workflowStepLabel(call.cell);
                    const activate = () => {
                        if (direction === 'child') {
                            workspace.openChild(call.key, destination.id, {
                                variableName, stepId,
                                reference: stepId ? { path, activityName: 'UpdateParentVariableActivity' } : undefined,
                            });
                        } else {
                            workspace.goToCaller(call.key, variableName ? { variableName, stepId: undefined } : {
                                reference: { path, activityName: 'WorkflowActivity' },
                            });
                        }
                    };
                    return (
                        <li key={JSON.stringify([call.key, direction, kind, link.field, path, stepId, variableName])}>
                            <span>{label} · {details}</span>
                            {link.version && <span> · CLM version {link.version}</span>}
                            <button type="button" onClick={activate}>
                                {variableName ? `Trace ${variableName} in ` : 'Open step in '}{workflowLabel(destination)}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </details>
    );
}
