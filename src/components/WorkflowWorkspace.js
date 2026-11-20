import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useState } from 'react';
import initialData from '../../data/New Workflow.json';
import {
    NodeProvider, useWorkflowActions, useWorkflowData, useWorkflowHistory, useWorkflowMetadata,
} from '../contexts/NodeContext';
import { workflowTitle, workspaceReducer } from '../utils/workflowWorkspace';
import Header from './Header';
import WorkflowDiagram from './WorkflowDiagram';

const freshDocument = (documents = []) => {
    const data = structuredClone(initialData);
    const names = new Set(documents.map((doc) => doc.session?.title || workflowTitle(doc.initialData, doc.filename)));
    let name = 'New Workflow';
    for (let n = 2; names.has(name); n++) name = `New Workflow ${n}`;
    data.cells.find((cell) => cell.activityName === 'StartActivity').workflowName.value = name;
    return { id: crypto.randomUUID(), initialData: data, filename: '' };
};

// Keep the providers alive outside Activity: each tab owns its data and history.
// Activity retains canvas/form state but disconnects hidden editor effects.
function SessionBridge({ document, onReport }) {
    const { data } = useWorkflowData();
    const actions = useWorkflowActions();
    const history = useWorkflowHistory();
    const { workflowName } = useWorkflowMetadata();
    const [downloaded, setDownloaded] = useState(() => JSON.stringify(document.initialData));
    const serialized = useMemo(() => JSON.stringify(data), [data]);
    const markDownloaded = useCallback((snapshot) => setDownloaded(JSON.stringify(snapshot)), []);
    const session = useMemo(() => ({
        title: workflowName?.value || workflowTitle(data, document.filename),
        dirty: serialized !== downloaded,
        ...actions,
        undo: history.undo, redo: history.redo, canUndo: history.canUndo, canRedo: history.canRedo,
        markDownloaded,
    }), [actions, data, document.filename, downloaded, history, markDownloaded, serialized, workflowName]);
    useLayoutEffect(() => {
        onReport(document.id, session);
    }, [document.id, onReport, session]);
    return null;
}

export default function WorkflowWorkspace() {
    const [workspace, dispatch] = useReducer(workspaceReducer, {
        documents: [{ id: 'initial-workflow', initialData, filename: '', starter: true }],
        activeId: 'initial-workflow',
    });
    const onReport = useCallback((id, session) => dispatch({ type: 'report', id, session }), []);
    const dirty = workspace.documents.some((doc) => doc.session?.dirty);
    useEffect(() => {
        if (!dirty) return;
        const beforeUnload = (event) => {
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', beforeUnload);
        return () => window.removeEventListener('beforeunload', beforeUnload);
    }, [dirty]);
    return (
        <>
            <Header
                documents={workspace.documents}
                activeId={workspace.activeId}
                onActivate={(id) => dispatch({ type: 'activate', id })}
                onOpen={(documents) => dispatch({ type: 'open', documents, replaceStarter: true })}
                onNew={() => dispatch({ type: 'open', documents: [freshDocument(workspace.documents)] })}
                onClose={(id) => dispatch({ type: 'close', id, fallback: { ...freshDocument(), starter: true } })}
            />
            {workspace.documents.map((document) => (
                <NodeProvider key={document.id} initialWorkflow={document.initialData}
                    initialName={workflowTitle(document.initialData, document.filename)}>
                    <SessionBridge document={document} onReport={onReport} />
                    {/* The active marker must update before Activity suspends its children. */}
                    <div role="tabpanel" id={`workflow-panel-${document.id}`}
                        aria-labelledby={`workflow-tab-${document.id}`}
                        hidden={document.id !== workspace.activeId}
                        data-workflow-active={document.id === workspace.activeId ? 'true' : 'false'}>
                        <Activity mode={document.id === workspace.activeId ? 'visible' : 'hidden'}>
                            <WorkflowDiagram />
                        </Activity>
                    </div>
                </NodeProvider>
            ))}
        </>
    );
}
