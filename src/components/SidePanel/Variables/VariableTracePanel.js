import { useId, useMemo, useState } from 'react';
import { Button, Combobox, NativeSelect, createListCollection } from '@chakra-ui/react';
import { FiChevronDown } from 'react-icons/fi';
import { formatTraceLocation } from '../../../utils/traceLocation';
import SubWorkflowTrace from './SubWorkflowTrace';

const accessLabels = { read: 'Read', write: 'Write', readwrite: 'Read + write', unknown: 'Unknown' };
const sourceLabels = { expression: 'Expression', template: 'Merge tag', text: 'Configured text', variable: 'Configured field', field: 'Configured field', 'iterator-source': 'Iterator source binding' };
const operationMessages = {
    assignment: 'Assignment in expression; workflow effect unresolved.',
    'compound-assignment': 'Compound assignment in expression; workflow effect unresolved.',
    increment: 'Increment in expression; workflow effect unresolved.',
    decrement: 'Decrement in expression; workflow effect unresolved.',
    mutation: 'Mutation of retrieved value; workflow effect unresolved.',
    call: 'Call using retrieved value; workflow effect unresolved.',
    argument: 'Retrieved value passed to other code; workflow effect unresolved.',
    unresolved: 'Expression operation could not be resolved.',
    'unresolved-use': 'Use of retrieved value could not be resolved.',
};
const conditionalOperationMessages = {
    mutation: 'Mutation through a conditional value; effect on this variable unresolved.',
    call: 'Call using a conditional value; effect on this variable unresolved.',
    argument: 'Conditional value passed to other code; effect on this variable unresolved.',
};
const originLabels = { incoming: 'Incoming content', system: 'System', 'built-in': 'Built-in' };
const isUndeclared = (variable) => !variable.declared && !['System', 'Runtime'].includes(variable.type);
const countLabel = (count, label) => `${count} ${label}${count === 1 ? '' : 's'}`;
const PAGE_SIZE = 40;

const VariableType = ({ variable }) => (
    <span className="variable-trace-type">
        {variable.type}{variable.valueEditable === false ? ' · Value editing disabled' : ''}{variable.secret ? ' · Secret' : ''}
        {originLabels[variable.origin] && variable.type !== 'System' ? ` · ${originLabels[variable.origin]}` : ''}
        {isUndeclared(variable) ? ' · Not declared' : ''}
    </span>
);

// Search is a draft: only an explicit option selection changes the active trace.
function VariableSelector({ variables, selectedName, onSelect }) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [usage, setUsage] = useState('all');
    const choices = useMemo(() => variables.filter((variable) =>
        variable.name.toLowerCase().includes(query.trim().toLowerCase()) &&
        (usage === 'all' || (usage === 'used' && variable.summary.references > 0) ||
            (usage === 'unused' && variable.summary.references === 0) ||
            (usage === 'undeclared' && isUndeclared(variable)))), [variables, query, usage]);
    const collection = useMemo(() => createListCollection({
        items: choices, itemToValue: (variable) => variable.name, itemToString: (variable) => variable.name,
    }), [choices]);

    return (
        <Combobox.Root collection={collection} value={selectedName ? [selectedName] : []}
            inputValue={open ? query : selectedName} open={open} openOnClick
            composite={false} inputBehavior="autohighlight" lazyMount unmountOnExit
            positioning={{ strategy: 'fixed', placement: 'bottom-start', sameWidth: true, gutter: 4, hideWhenDetached: true }}
            scrollToIndexFn={({ getElement }) => {
                // Only the list scrolls; keep the usage filter and the workflow in place.
                const option = getElement();
                if (!option) return;
                const list = option.parentElement;
                const itemBounds = option.getBoundingClientRect(), listBounds = list.getBoundingClientRect();
                if (itemBounds.top < listBounds.top) list.scrollTop += itemBounds.top - listBounds.top;
                else if (itemBounds.bottom > listBounds.bottom) list.scrollTop += itemBounds.bottom - listBounds.bottom;
            }}
            onInputValueChange={({ inputValue, reason }) => {
                if (reason === 'input-change') setQuery(inputValue);
            }}
            onOpenChange={({ open: nextOpen, reason }) => {
                setOpen(nextOpen);
                if (!nextOpen || reason !== 'input-change') setQuery('');
            }}
            onBlur={(event) => {
                // Close before a workflow tab can hide this editor and suspend its effects.
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    setOpen(false);
                    setQuery('');
                }
            }}
            onSelect={({ itemValue }) => onSelect(itemValue)}>
            <Combobox.Control>
                <Combobox.Input aria-label="Find a variable" aria-haspopup="dialog" placeholder="Find a variable…" bg="white" />
                <Combobox.IndicatorGroup>
                    <Combobox.Trigger aria-label="Choose variable"><FiChevronDown /></Combobox.Trigger>
                </Combobox.IndicatorGroup>
            </Combobox.Control>
            <Combobox.Positioner zIndex="popover">
                {/* Switching workflows can suspend the popup's unmount animation. */}
                <Combobox.Content aria-label="Choose variable" aria-labelledby={undefined}
                    display={open ? 'flex' : 'none'}
                    maxH="min(320px, var(--available-height, 320px))" overflow="hidden" p={0}>
                    <div className="variable-trace-picker-filter" onPointerDown={(event) => event.stopPropagation()}>
                        {selectedName && <h2 className="variable-trace-current">Tracing {selectedName}</h2>}
                        <NativeSelect.Root size="sm">
                            <NativeSelect.Field aria-label="Show variables" value={usage}
                                onChange={(event) => setUsage(event.target.value)}>
                                <option value="all">All variables</option>
                                <option value="used">With references</option>
                                <option value="unused">No detected references</option>
                                <option value="undeclared">Not declared</option>
                            </NativeSelect.Field>
                            <NativeSelect.Indicator />
                        </NativeSelect.Root>
                    </div>
                    <Combobox.List aria-label="Variables to trace" aria-labelledby={undefined} className="variable-trace-picker">
                        {choices.length === 0 ? (
                            <Combobox.Empty className="variable-trace-empty">
                                {variables.length ? 'No variables match these filters.' : 'No variables available.'}
                            </Combobox.Empty>
                        ) : choices.map((variable) => (
                            <Combobox.Item key={variable.name} item={variable} className="variable-trace-choice">
                                <span className="variable-trace-choice-name">
                                    <Combobox.ItemText as="span">{variable.name}</Combobox.ItemText>
                                    <VariableType variable={variable} />
                                </span>
                                <span className="variable-trace-count" title={countLabel(variable.summary.references, 'reference')}>
                                    {countLabel(variable.summary.references, 'ref')}
                                </span>
                            </Combobox.Item>
                        ))}
                    </Combobox.List>
                </Combobox.Content>
            </Combobox.Positioner>
        </Combobox.Root>
    );
}

function TraceLocation({ reference, onNavigate }) {
    const label = formatTraceLocation(reference);
    return (
        <div className="variable-trace-location">
            {onNavigate ? <button type="button" className="variable-trace-field-link" onClick={onNavigate}>{label}</button> : <span>{label}</span>}
        </div>
    );
}

export default function VariableTracePanel({
    index, trace, selectedName, onSelect, access, onAccessChange,
    path, onPathChange, onFocusStep, onFit,
}) {
    const id = useId();
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
    const selectedVariable = index.variables.find((variable) => variable.name === selectedName);
    const hasReferences = (selectedVariable?.summary.references ?? 0) > 0;
    const diagnostics = (trace?.diagnostics ?? index.diagnostics).filter((issue) => !['expression-not-analyzed', 'name-matching-pending'].includes(issue.code));
    const paths = [...new Set(selectedVariable?.references.map((ref) => ref.value) || [])]
        .filter((value) => value !== selectedName).sort();
    const select = (name) => {
        if (name === selectedName) return;
        setVisibleCount(PAGE_SIZE);
        onSelect(name);
    };

    return (
        <section className="variable-trace-panel" aria-label="Variable tracer">
            {index.analyzing && <p className="variable-trace-summary" role="status">Analyzing references…</p>}
            {index.analysisError && <p className="variable-trace-summary" role="alert">
                {index.analysisError} <button type="button" onClick={index.retryAnalysis}>Retry analysis</button>
            </p>}
            <VariableSelector variables={index.variables} selectedName={selectedName} onSelect={select} />
            {trace && (
                <div className="variable-trace-results">
                    <VariableType variable={trace.variable} />
                    {hasReferences && (
                        <>
                            <p className="variable-trace-summary" role="status" title="Configured references; counts do not indicate runtime execution">
                                {countLabel(trace.summary.steps, 'step')} · {countLabel(trace.summary.reads, 'read')} · {countLabel(trace.summary.writes, 'write')}
                                {trace.summary.unknown > 0 && ` · ${trace.summary.unknown} unknown`}
                            </p>
                            <div className="variable-trace-filters">
                                <NativeSelect.Root size="sm" minWidth="0" flex="1 1 150px">
                                    <NativeSelect.Field aria-label="Reference type" value={access}
                                        onChange={(event) => onAccessChange(event.target.value)}>
                                        <option value="all">All references</option>
                                        <option value="read">Reads</option>
                                        <option value="write">Writes</option>
                                        {(selectedVariable.summary.unknown > 0 || access === 'unknown') && <option value="unknown">Unknown</option>}
                                    </NativeSelect.Field>
                                    <NativeSelect.Indicator />
                                </NativeSelect.Root>
                                <Button size="sm" variant="outline" title="Fit matching steps and connecting workflow paths" onClick={onFit} disabled={!trace.steps.length}>Fit trace</Button>
                            </div>
                        </>
                    )}
                    {paths.length > 0 && (
                        <div className="variable-trace-path">
                            <label htmlFor={`${id}-path`}>Variable path</label>
                            <NativeSelect.Root size="sm">
                                <NativeSelect.Field id={`${id}-path`} value={path} title={path || 'Entire variable'}
                                    onChange={(event) => onPathChange(event.target.value)}>
                                    <option value="">Entire variable</option>
                                    {paths.map((value) => <option key={value} value={value}>
                                        {value.startsWith(`${selectedName}.`) ? value.slice(selectedName.length + 1) : value}
                                    </option>)}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                        </div>
                    )}
                    {trace.variable.iteratorSource && (
                        <div className="variable-trace-related">
                            <span>Iterator source</span>
                            <code>{trace.variable.iteratorSource.path || 'No source configured'}</code>
                            {trace.variable.iteratorSource.variable && (
                                <button type="button" onClick={() => select(trace.variable.iteratorSource.variable)}>
                                    Trace source {trace.variable.iteratorSource.variable}
                                </button>
                            )}
                        </div>
                    )}
                    {trace.variable.usedByIterators?.length > 0 && (
                        <div className="variable-trace-related">
                            <span>Used by</span>
                            {trace.variable.usedByIterators.map((name) => (
                                <button key={name} type="button" onClick={() => select(name)}>Trace iterator {name}</button>
                            ))}
                        </div>
                    )}
                    <SubWorkflowTrace trace={trace} />
                    {trace.steps.length === 0 && !index.analyzing && (
                        <p className="variable-trace-empty">{hasReferences
                            ? 'No references match these filters.'
                            : index.analysisError ? 'Some references are unavailable.' : 'No references detected.'}</p>
                    )}
                    <div className="variable-trace-steps">
                        {trace.steps.slice(0, visibleCount).map((step) => (
                            <article className="variable-trace-step" key={step.id}>
                                <button type="button" className="variable-trace-step-title" onClick={() => onFocusStep(step.id)}>
                                    <span>{step.name}</span>
                                    <span className={`variable-trace-access variable-trace-access-${step.access}`}>
                                        {accessLabels[step.access]}{step.hasUnknownAccess && step.access !== 'unknown' ? ' + unknown' : ''}
                                    </span>
                                </button>
                                <details>
                                    <summary>{step.references.length} reference{step.references.length === 1 ? '' : 's'}</summary>
                                    <ul>
                                        {step.references.map((ref, i) => (
                                            <li key={`${ref.path}:${ref.offset ?? i}`}>
                                                <span>{accessLabels[ref.access]} · {sourceLabels[ref.source] || ref.source}</span>
                                                {ref.access === 'unknown' && <p>{ref.source === 'iterator-source' ? 'Source binding'
                                                    : ref.conditional && ref.operation !== 'unresolved'
                                                        ? conditionalOperationMessages[ref.operation] || 'Conditional value used here; effect on this variable unresolved.'
                                                    : operationMessages[ref.operation] || 'Read/write access is unresolved.'}</p>}
                                                {(ref.value !== selectedName || ref.sourceValue || path) && <code>{ref.sourceValue || ref.value}</code>}
                                                {ref.viaIterator && <p>Iterator: {ref.viaIterator}</p>}
                                                {ref.parentTarget && <p>Parent target: {ref.parentTarget.variable}{ref.parentTarget.workflow ? ` (${ref.parentTarget.workflow})` : ''}</p>}
                                                {path && path.startsWith(`${ref.value}.`) &&
                                                    <p className="variable-trace-type">{ref.value === selectedName ? 'Whole variable' : 'Parent path'}</p>}
                                                {ref.assignment && <code>← {ref.assignment.preview}</code>}
                                                <TraceLocation reference={ref} onNavigate={() => onFocusStep(step.id, ref)} />
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            </article>
                        ))}
                    </div>
                    {trace.steps.length > visibleCount && (
                        <Button size="sm" variant="outline" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
                            Show more steps ({trace.steps.length - visibleCount} remaining)
                        </Button>
                    )}
                </div>
            )}
            {diagnostics.length > 0 && (
                <details className="variable-trace-notes">
                    <summary>Workflow analysis notes ({diagnostics.length})</summary>
                    <ul>
                        {diagnostics.map((issue, i) => (
                            <li key={i}>
                                {issue.id && <button type="button" onClick={() => onFocusStep(issue.id)}>{issue.name}</button>}
                                <span>{issue.message}</span>
                                {issue.path && <TraceLocation reference={issue} onNavigate={issue.id ? () => onFocusStep(issue.id, issue) : undefined} />}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>
    );
}
