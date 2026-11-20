import { createContext, useContext } from 'react';
import { Box } from '@chakra-ui/react';

export const FieldNavigationContext = createContext({ owner: '', path: '' });
export const useFieldPath = () => useContext(FieldNavigationContext);

export const clearTraceField = (owner) => {
    document.querySelectorAll('[data-trace-field]').forEach((element) => {
        if (element.dataset.fieldOwner === owner) element.removeAttribute('data-trace-field');
    });
};

// Paths follow the serialized CLM data, including collection indices. Context
// also follows portals, so a reference can lead into an existing field editor.
export function FieldAnchor({ path = '', as: Component = Box, children, ...props }) {
    const parent = useFieldPath();
    const fullPath = [parent.path, path].filter(Boolean).join('.');
    return (
        <FieldNavigationContext.Provider value={{ owner: parent.owner, path: fullPath }}>
            <Component {...props} data-field-owner={parent.owner} data-field-path={fullPath} tabIndex={-1}>
                {children}
            </Component>
        </FieldNavigationContext.Provider>
    );
}

const containsPath = (parent, target) => {
    const parts = parent.split('.');
    const targetParts = target.split('.');
    return parts.length <= targetParts.length && parts.every((part, index) => part === '*' || part === targetParts[index]);
};

export function revealTraceField(owner, reference) {
    const path = `data.${reference.path}`;
    const opened = new Set();
    let frame;
    let settleFrame;
    let stopped = false;
    const owned = (selector) => [...document.querySelectorAll(selector)]
        .filter((element) => element.dataset.fieldOwner === owner && element.getClientRects().length);
    const stop = () => {
        stopped = true;
        observer.disconnect();
        clearTimeout(timeout);
        cancelAnimationFrame(frame);
        cancelAnimationFrame(settleFrame);
    };
    const focus = (target) => {
        clearTraceField(owner);
        target.dataset.traceField = 'true';
        const control = target.matches('input, textarea, select, [contenteditable="true"]') ? target :
            target.querySelector('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled), [contenteditable="true"]');
        const destination = control || target;
        destination.focus({ preventScroll: true });
        destination.scrollIntoView({ block: 'center', inline: 'nearest' });
        const textSelection = destination instanceof HTMLTextAreaElement ||
            (destination instanceof HTMLInputElement && Number.isInteger(destination.selectionStart));
        if (textSelection && reference.line) {
            const lines = destination.value.split('\n');
            const start = lines.slice(0, reference.line - 1).reduce((length, line) => length + line.length + 1, 0) + Math.max(0, (reference.column || 1) - 1);
            destination.setSelectionRange(start, start);
        }
    };
    const scan = () => {
        if (stopped) return;
        let targets = owned('[data-field-path]').filter((element) => containsPath(element.dataset.fieldPath, path));
        if (!targets.length) targets = owned('[data-field-root]').filter((element) => element.dataset.fieldPath.split('.')[1] === path.split('.')[1]);
        // Prefer a more specific field, then the editor inside its portal.
        const target = targets.sort((a, b) => a.dataset.fieldPath.split('.').length - b.dataset.fieldPath.split('.').length).at(-1);
        if (!target) return;
        const editors = owned('[data-field-editor]').filter((element) => containsPath(element.dataset.fieldEditor, path));
        const editor = editors.filter((element) => !opened.has(element) && !element.disabled).at(-1);
        if (editor) {
            opened.add(editor);
            // Let a containing dialog register its focus trap before opening
            // a nested editor. Opening both during the same DOM mutation can
            // leave the child dialog hidden from the accessibility tree.
            frame = requestAnimationFrame(() => {
                settleFrame = requestAnimationFrame(() => { if (!stopped) editor.click(); });
            });
            return;
        }
        // Wait for the editor requested above to mount before moving focus.
        if ([...opened].some((button) => !owned('[data-field-dialog]').some((dialog) => dialog.dataset.fieldDialog === button.dataset.fieldEditor))) return;
        observer.disconnect();
        clearTimeout(timeout);
        // Dialog focus management runs as it mounts. Reveal the reference after it.
        frame = requestAnimationFrame(() => {
            settleFrame = requestAnimationFrame(() => { if (!stopped) focus(target); });
        });
    };
    const observer = new MutationObserver(scan);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-state', 'style'] });
    const timeout = setTimeout(stop, 3000);
    scan();
    return stop;
}
