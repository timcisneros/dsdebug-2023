import { useEffect, useRef, useState } from 'react';
import { AiOutlineUpload, AiOutlineDownload } from 'react-icons/ai';
import { FiPlus, FiRotateCcw, FiRotateCw, FiX } from 'react-icons/fi';
import { parseWorkflowFile, workflowTitle } from '../utils/workflowWorkspace';

export default function Header({ documents, activeId, onActivate, onOpen, onNew, onClose, callerControls }) {
    const active = documents.find((document) => document.id === activeId);
    const session = active?.session;
    const [error, setError] = useState('');
    const [opening, setOpening] = useState(false);
    const [rename, setRename] = useState(null);
    const tablistRef = useRef(null);
    const uploadRef = useRef(null);
    const renameRef = useRef(null);
    const titleOf = (document) => document.session?.title || workflowTitle(document.initialData, document.filename);

    useEffect(() => {
        const tablist = tablistRef.current;
        const activeTab = tablist?.querySelector('[data-active="true"]');
        if (!tablist || !activeTab) return;
        const revealActiveTab = () => {
            // Tab size can change when an edit adds the unsaved marker.
            // Reveal the tab within its strip without scrolling the editor.
            const strip = tablist.getBoundingClientRect();
            const tab = activeTab.getBoundingClientRect();
            const left = strip.left + tablist.clientLeft;
            const right = left + tablist.clientWidth;
            if (tab.left < left) tablist.scrollLeft += tab.left - left;
            else if (tab.right > right) tablist.scrollLeft += tab.right - right;
        };
        revealActiveTab();
        const observer = new ResizeObserver(revealActiveTab);
        observer.observe(tablist);
        observer.observe(activeTab);
        return () => observer.disconnect();
    }, [activeId, documents.length]);
    const renameId = rename?.id;
    useEffect(() => {
        if (renameId) {
            renameRef.current?.focus({ preventScroll: true });
            renameRef.current?.select();
        }
    }, [renameId]);

    useEffect(() => {
        const handleHistoryShortcut = (event) => {
            const target = event.target;
            if (event.defaultPrevented || target?.isContentEditable ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) ||
                (!event.ctrlKey && !event.metaKey)) return;
            const key = event.key.toLowerCase();
            const changed = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)
                ? session?.redo() : key === 'z' && !event.shiftKey ? session?.undo() : false;
            if (changed) event.preventDefault();
        };
        window.addEventListener('keydown', handleHistoryShortcut);
        return () => window.removeEventListener('keydown', handleHistoryShortcut);
    }, [session]);

    const handleFileUpload = async (event) => {
        const files = [...event.target.files];
        event.target.value = ''; // Selecting the same file again opens another independent tab.
        if (!files.length) return;
        setOpening(true);
        setError('');
        const results = await Promise.all(files.map(async (file) => {
            try {
                return { document: { id: crypto.randomUUID(), filename: file.name, initialData: parseWorkflowFile(await file.text()) } };
            } catch (cause) {
                return { error: `${file.name}: ${cause.message}` };
            }
        }));
        onOpen(results.flatMap((result) => result.document ? [result.document] : []));
        setError(results.filter((result) => result.error).map((result) => result.error).join('\n'));
        setOpening(false);
    };

    const download = () => {
        if (!session) return;
        const snapshot = session.getData();
        const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${session.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'workflow'}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        session.markDownloaded(snapshot);
    };
    const close = (document) => {
        if (document.session?.dirty && !window.confirm(
            `"${titleOf(document)}" has changes that have not been downloaded. Close it and discard those changes?`
        )) return;
        onClose(document.id);
        requestAnimationFrame(() => {
            tablistRef.current?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
        });
    };
    const beginRename = (document) => {
        onActivate(document.id);
        setRename({ id: document.id, name: titleOf(document) });
    };
    const commitRename = () => {
        if (!rename) return;
        const result = documents.find((document) => document.id === rename.id)?.session?.updateWorkflowName(rename.name);
        setError(result?.ok ? '' : result?.error || 'Workflow is not ready.');
        setRename(null);
    };
    const tabKeyDown = (event, document) => {
        const index = documents.findIndex((item) => item.id === document.id);
        const targetIndex = {
            ArrowLeft: (index - 1 + documents.length) % documents.length,
            ArrowRight: (index + 1) % documents.length,
            Home: 0, End: documents.length - 1,
        }[event.key];
        if (targetIndex !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            const target = documents[targetIndex];
            onActivate(target.id);
            tablistRef.current?.querySelector(`#workflow-tab-${target.id}`)?.focus({ preventScroll: true });
        } else if (event.key === 'Delete') {
            event.preventDefault();
            event.stopPropagation();
            close(document);
        } else if (event.key === 'F2') {
            event.preventDefault();
            beginRename(document);
        }
    };

    return (
        <header className="workspace-header" aria-label="Workflow designer">
            <div className="workflow-tab-strip">
                <div className="workflow-tabs" role="tablist" aria-label="Open workflows" ref={tablistRef}>
                    {documents.map((document) => (
                        <div className="workflow-tab" data-active={document.id === activeId} key={document.id}>
                            {rename?.id === document.id ? (
                                <input ref={renameRef} className="workflow-tab-rename" aria-label="Rename workflow"
                                    maxLength={200} value={rename.name}
                                    onChange={(event) => setRename({ ...rename, name: event.target.value })}
                                    onBlur={commitRename}
                                    onKeyDown={(event) => {
                                        event.stopPropagation();
                                        if (event.key === 'Enter') { event.preventDefault(); commitRename(); }
                                        if (event.key === 'Escape') { event.preventDefault(); setRename(null); }
                                    }} />
                            ) : (
                                <button type="button" role="tab" id={`workflow-tab-${document.id}`}
                                    aria-controls={`workflow-panel-${document.id}`}
                                    aria-selected={document.id === activeId}
                                    tabIndex={document.id === activeId ? 0 : -1}
                                    title={`${titleOf(document)}${document.filename ? `\n${document.filename}` : ''}${document.session?.dirty ? '\nChanges not downloaded' : ''}\nDouble-click or press F2 to rename`}
                                    onClick={() => onActivate(document.id)}
                                    onDoubleClick={() => beginRename(document)}
                                    onKeyDown={(event) => tabKeyDown(event, document)}>
                                    <span className="workflow-tab-title">{titleOf(document)}</span>
                                    {document.session?.dirty && <span className="workflow-tab-dirty" aria-label="Changes not downloaded">●</span>}
                                </button>
                            )}
                            <button type="button" className="workflow-tab-close" aria-label={`Close ${titleOf(document)}`}
                                title="Close workflow" onClick={() => close(document)}><FiX /></button>
                        </div>
                    ))}
                </div>
                <button type="button" className="workflow-tab-new" aria-label="New workflow"
                    title="New workflow" onClick={onNew}><FiPlus /></button>
            </div>
            <div className="workspace-actions">
                {callerControls}
                <button type="button" aria-label="Undo workflow change" title="Undo (Ctrl/Cmd+Z)"
                    disabled={!session?.canUndo} onClick={() => session.undo()}><FiRotateCcw /></button>
                <button type="button" aria-label="Redo workflow change" title="Redo (Ctrl/Cmd+Shift+Z)"
                    disabled={!session?.canRedo} onClick={() => session.redo()}><FiRotateCw /></button>
                <button type="button" aria-label="Open workflow files" title="Open one or more workflow JSON files"
                    disabled={opening} onClick={() => uploadRef.current?.click()}><AiOutlineUpload /></button>
                <input ref={uploadRef} id="upload-input" type="file" accept=".json,application/json"
                    multiple hidden onChange={handleFileUpload} />
                <button type="button" aria-label="Download JSON File" title="Download active workflow"
                    disabled={!session} onClick={download}><AiOutlineDownload /></button>
            </div>
            {error && <div className="workspace-error" role="alert">
                <span>{error}</span><button type="button" aria-label="Dismiss file error" onClick={() => setError('')}><FiX /></button>
            </div>}
        </header>
    );
}
