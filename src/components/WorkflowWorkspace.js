import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useState } from 'react';
import initialData from '../../data/New Workflow.json';
import {
    NodeProvider, useWorkflowActions, useWorkflowData, useWorkflowHistory, useWorkflowMetadata,
} from '../contexts/NodeContext';
import { WorkflowRelationshipContext } from '../contexts/WorkflowRelationshipContext';
import { buildWorkflowRelationships } from '../utils/workflowRelationships';
import { workflowTitle, workspaceReducer } from '../utils/workflowWorkspace';
import Header from './Header';
import WorkflowDiagram from './WorkflowDiagram';
import { WorkflowCallers } from './WorkflowRelationshipControls';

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
        data,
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
    const [associations, setAssociations] = useState(() => new Map());
    const [callTrail, setCallTrail] = useState([]);
    const [visit, setVisit] = useState(null);
    const relationships = useMemo(
        () => buildWorkflowRelationships(workspace.documents, associations),
        [workspace.documents, associations]
    );
    const lastCall = callTrail.at(-1);
    const returnCall = lastCall?.childId === workspace.activeId
        ? relationships.calls.get(lastCall.key)
        : undefined;

    const navigate = useCallback((documentId, destination) => {
        setVisit(destination ? { ...destination, documentId } : null);
        dispatch({ type: 'activate', id: documentId });
    }, []);

    const openChild = useCallback((key, childId, destination) => {
        const call = relationships.calls.get(key);
        if (!call?.candidates.some((child) => child.id === childId)) return;
        if (call.target?.id !== childId) {
            const { name, version } = call.reference;
            setAssociations((current) => new Map(current).set(key, { targetId: childId, name, version }));
        }
        setCallTrail((current) => [
            ...(current.at(-1)?.childId === call.documentId ? current : []),
            { key, callerId: call.documentId, childId },
        ]);
        navigate(childId, destination);
    }, [navigate, relationships]);

    const goToCaller = useCallback((key, destination = {}) => {
        const call = relationships.calls.get(key);
        if (!call) return;
        setCallTrail((current) => current.at(-1)?.key === key ? current.slice(0, -1) : []);
        navigate(call.documentId, { stepId: call.cell.id, ...destination });
    }, [navigate, relationships]);

    const closeWorkflow = (id) => {
        setAssociations((current) => new Map([...current].filter(([key, entry]) =>
            entry.targetId !== id && relationships.calls.get(key)?.documentId !== id
        )));
        setCallTrail((current) => current.filter(({ callerId, childId }) => callerId !== id && childId !== id));
        setVisit((current) => current?.documentId === id ? null : current);
        dispatch({ type: 'close', id, fallback: { ...freshDocument(), starter: true } });
    };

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
                onClose={closeWorkflow}
                callerControls={<WorkflowCallers
                    key={workspace.activeId}
                    documentId={workspace.activeId}
                    goToCaller={goToCaller}
                    relationships={relationships}
                    returnCall={returnCall}
                />}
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
                            <WorkflowRelationshipContext.Provider value={{
                                documentId: document.id,
                                relationships,
                                openChild,
                                goToCaller,
                                visit: document.id === workspace.activeId && visit?.documentId === document.id ? visit : null,
                            }}>
                                <WorkflowDiagram />
                            </WorkflowRelationshipContext.Provider>
                        </Activity>
                    </div>
                </NodeProvider>
            ))}
        </>
    );
}
