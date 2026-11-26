import { useState } from 'react';
import { Box, Button, NativeSelect, Text, VStack } from '@chakra-ui/react';
import { FiArrowLeft, FiGitPullRequest } from 'react-icons/fi';
import { useWorkflowRelationships } from '../contexts/WorkflowRelationshipContext';
import {
    getChildOutputSteps,
    workflowCallKey,
    workflowLabel,
    workflowStepLabel,
} from '../utils/workflowRelationships';

function ChildWorkflowChoice({ call, openChild }) {
    const [choice, setChoice] = useState('');
    const selected = call.candidates.find(({ id }) => id === choice) ??
        call.target ?? (call.candidates.length === 1 ? call.candidates[0] : undefined);
    const labels = call.candidates.map(workflowLabel);
    const outputs = getChildOutputSteps(call);
    return (
        <VStack align="stretch" gap={2}>
            {call.candidates.length > 1 && (
                <NativeSelect.Root size="sm">
                    <NativeSelect.Field
                        aria-label="Local child workflow"
                        value={selected?.id ?? ''}
                        onChange={(event) => setChoice(event.target.value)}
                    >
                        <option value="" disabled>Choose an open export</option>
                        {call.candidates.map((child, index) => (
                            <option key={child.id} value={child.id}>
                                {labels[index]}{labels.indexOf(labels[index]) !== labels.lastIndexOf(labels[index]) ? ` [${index + 1}]` : ''}
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            )}
            <Text fontSize="xs" color="fg.muted">
                {call.reference.version ? `CLM version ${call.reference.version}` : 'Currently published in CLM'}.
                {' '}{selected ? `Local export: ${workflowLabel(selected)}. Version unverified.` : 'Choose the local export to inspect.'}
            </Text>
            <Button size="sm" variant="outline" disabled={!selected}
                onClick={() => openChild(call.key, selected.id)}>
                Open child workflow
            </Button>
            {selected?.id === call.target?.id && outputs.length > 0 && (
                <Box as="details" className="additional-step-fields">
                    <Box as="summary" fontSize="sm">Workflow outputs</Box>
                    <VStack align="stretch" gap={1} mt={2}>
                        {outputs.map((step) => (
                            <Button key={step.id} size="sm" variant="ghost" justifyContent="start"
                                onClick={() => openChild(call.key, call.target.id, {
                                    stepId: step.id,
                                    reference: { path: 'outputProperty.value', activityName: step.activityName },
                                })}>
                                {workflowStepLabel(step)}
                            </Button>
                        ))}
                    </VStack>
                </Box>
            )}
        </VStack>
    );
}

export function OpenChildWorkflow({ stepId }) {
    const workspace = useWorkflowRelationships();
    const call = workspace?.relationships.calls.get(workflowCallKey(workspace.documentId, stepId));
    if (!call || call.reference.status === 'unconfigured') return null;
    if (call.reference.status === 'dynamic') {
        return <Text fontSize="xs" color="fg.muted">CLM resolves the child workflow expression at runtime.</Text>;
    }
    if (!call.candidates.length) {
        return <Text fontSize="xs" color="fg.muted">Open a JSON export with the Workflow Name “{call.reference.name}” to inspect the child.</Text>;
    }
    return <ChildWorkflowChoice key={JSON.stringify(call.reference)} call={call} openChild={workspace.openChild} />;
}

export function WorkflowCallers({ documentId, goToCaller, relationships, returnCall }) {
    const callers = relationships.callersByDocument.get(documentId) ?? [];
    if (!callers.length && !returnCall) return null;
    return (
        <div className="workflow-callers" aria-label="Workflow callers">
            {returnCall && (
                <button type="button" aria-label="Back to caller" title="Back to caller"
                    onClick={() => goToCaller(returnCall.key)}>
                    <FiArrowLeft />
                </button>
            )}
            {(callers.length > 1 || !returnCall) && callers.length > 0 && (
                <details>
                    <summary aria-label="Show workflow callers" title="Show workflow callers">
                        <FiGitPullRequest />
                    </summary>
                    <ul>
                        {callers.map((call) => (
                            <li key={call.key}>
                                <button type="button" onClick={(event) => {
                                    event.currentTarget.closest('details').open = false;
                                    goToCaller(call.key);
                                }}>
                                    {workflowLabel(relationships.documentsById.get(call.documentId))} › {workflowStepLabel(call.cell)}
                                </button>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </div>
    );
}
