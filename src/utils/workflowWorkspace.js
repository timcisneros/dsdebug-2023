export const workflowTitle = (data, filename = '') =>
    data.cells.find((cell) => cell.activityName === 'StartActivity')?.workflowName?.value ||
    filename.replace(/\.json$/i, '') || 'Untitled workflow';

export const parseWorkflowFile = (text) => {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.cells)) throw new Error('Workflow JSON must contain a cells array.');
    const ids = new Set();
    for (const cell of data.cells) {
        if (!cell || typeof cell !== 'object' || typeof cell.id !== 'string' ||
            !cell.id || typeof cell.type !== 'string') {
            throw new Error('Every workflow cell must have an id and type.');
        }
        if (ids.has(cell.id)) throw new Error(`Duplicate cell id: ${cell.id}`);
        ids.add(cell.id);
    }
    return data;
};

export const workspaceReducer = (state, action) => {
    switch (action.type) {
        case 'open': {
            if (!action.documents.length) return state;
            const pristineStarter = action.replaceStarter && state.documents.length === 1 &&
                state.documents[0].starter && !state.documents[0].session?.dirty &&
                !state.documents[0].session?.canUndo && !state.documents[0].session?.canRedo;
            return {
                documents: [...(pristineStarter ? [] : state.documents), ...action.documents],
                activeId: action.documents[0].id,
            };
        }
        case 'activate':
            return state.documents.some((doc) => doc.id === action.id)
                ? { ...state, activeId: action.id } : state;
        case 'report':
            if (!state.documents.some((doc) => doc.id === action.id)) return state;
            return {
                ...state,
                documents: state.documents.map((doc) => doc.id === action.id
                    ? { ...doc, session: action.session } : doc),
            };
        case 'close': {
            const index = state.documents.findIndex((doc) => doc.id === action.id);
            if (index < 0) return state;
            const documents = state.documents.filter((doc) => doc.id !== action.id);
            if (!documents.length) return { documents: [action.fallback], activeId: action.fallback.id };
            return {
                documents,
                activeId: state.activeId === action.id
                    ? documents[Math.min(index, documents.length - 1)].id : state.activeId,
            };
        }
        default:
            return state;
    }
};
