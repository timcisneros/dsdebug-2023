# DSDebug

Visual tooling for building and debugging DocuSign CLM workflows.

At Bitwise Industries, tracing a variable through a large workflow meant
reading a dense exported JSON definition by hand. DSDebug parses those exports
and renders the workflow as an interactive graph, reducing an afternoon of
manual inspection to minutes of visual tracing.

[Live application](https://dsdebug-prod.vercel.app/) ·
[Portfolio case study](https://timcis.com/projects/dsdebug) ·
[Original 2022 tracer](https://github.com/timcisneros/dsdebug)

![A contract-management workflow rendered as an interactive graph](docs/images/workflow-graph.png)

## What it does

- Imports exported DocuSign CLM workflow definitions.
- Opens multiple workflows in compact header tabs with independent editing sessions.
- Renders steps, phases, decisions, success paths, and failure paths with
  React Flow.
- Traces typed variables through the steps that read and update them.
- Supports drag-and-drop authoring from a palette of CLM step types.
- Includes reusable workflow templates and an embedded inspection console.
- Keeps parsing and graph interaction client-side for immediate feedback.

## Project history

The 2022 version was an internal productivity tool focused on variable tracing.
This 2023 rebuild retained that tracer and added the visual editor, template
library, and console, turning the focused debugging aid into a workflow
workbench. Both versions remain available above.

## Stack

Next.js 16 · React 19 · React Flow 12 (`@xyflow/react`) · Chakra UI 3 ·
native HTML Drag and Drop API

## Run locally

Requires Node.js 24 LTS, pnpm 12.5.1 (pinned in `package.json`), and the .NET 10 SDK.
`pnpm dev`, `pnpm build`, and `pnpm test` build the local Roslyn analyzer automatically.
The running Next.js server needs the .NET 10 runtime and the compiler build output.
Expression analysis stays on this server; it does not call CLM or execute expression code.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Dependency build permissions are stored in `pnpm-workspace.yaml`, including
approval for `unrs-resolver`. See the [pnpm build approval documentation](https://pnpm.io/cli/approve-builds)
when adding a dependency that needs an installation script.

Open `http://localhost:3000`, load a bundled template, or upload an exported
workflow definition.

### Work with multiple workflows

Use **Open workflow files** in the header to select one or more JSON exports.
Each file opens in its own tab in the existing 48-pixel header row. Tabs scroll
horizontally when space is limited. The untouched initial blank workflow is
replaced by your first import; later imports leave open workflows intact.

Each tab retains its edits, undo/redo history, selection, canvas zoom and
position, console, sidebar, and trace filters. This lets you keep a parent,
its child workflows, and unrelated workflows open together, even when their
names or cell IDs match.

To inspect a sub-workflow, open its JSON export and select the parent’s
**Workflow** step. **Open child workflow** associates that call with the local
export you select. The call’s configured CLM name and version come from the
existing Workflow field. Local exports are labeled version unverified. The
association lasts while the files are open and is stored in the workspace.
Use **Back to caller** in the toolbar to return to the calling step, or
**Show workflow callers** to choose among associated calls.

The tracer’s **Sub-workflow references** section links configured Variables,
Kickoff Variable, and Update Parent Variable transfers across associated tabs.
It follows literal input selectors with compatible declarations and exposes
the child’s configured workflow output steps from the calling step settings.
Local reference counts still describe the selected workflow, and the links
describe stored configuration.

Use **+** beside the tabs for a new workflow. Double-click a tab or press
**F2** while it is focused to rename it. Arrow keys and Home/End
navigate focused workflow tabs. Download exports the active workflow only.
A dot marks changes since opening or the last download; closing a changed
tab asks before discarding them. Undo/redo and their keyboard shortcuts act
on the active tab.

Open tabs live in this browser session. Download changes before refreshing
or leaving; the browser warns when there are changes that have not been
downloaded. Workflow definitions are not uploaded or stored automatically.

### Trace a variable

Open the **Trace** tab in the left sidebar, search for a variable, and select
it. The selector stays above the references so you can search for another variable
without leaving the current trace. Escape or clicking away cancels a search;
reselecting the current variable keeps its reference and path filters.
The canvas outlines steps that read it (blue), write it (orange), or do
both (purple). Gray routes show possible connections between those steps,
including intermediate steps and loops.

Unrecognized configured fields are labeled **Unknown**, counted separately, and
excluded from read/write totals. Steps with both known and unknown references
keep their known access label with “+ unknown” and a dashed canvas outline;
steps with only unknown access use a gray dashed outline.

Totals reflect the current filters. Use **Reference type** to filter reads,
writes, or unknown access, and **Variable path** to
inspect an XML element or attribute. Path filtering includes its children and
access to parent paths, so replacing an entire XML variable stays visible.
Expand a step's references to see the CLM field label, source
(configured field, merge tag, or expression), line and column,
and configured assignment preview for recognized writes. Bracketed positions
count list entries from 1; click a field label to inspect its settings.
Click a step name to open its settings
and center it on the canvas. **Fit trace** frames the connected trace;
**Clear trace** restores the normal view. Traces update when saved workflow
data changes, including undo and redo.

The selector's **Show variables** filter offers variables with references,
no detected references, or undeclared references. System and runtime values
are not classified as undeclared. Stored value-editing and secret flags appear beside
the variable type. **Workflow analysis notes** show concrete
declaration issues for the selected variable and its iterator sources. Lookups
whose targets DSDebug cannot identify remain visible across traces, with links
to their fields. Empty variable selections do not produce notes.
Assignments to parent workflows use a separate scope;
their local input references are included, but parent targets are not treated
as local variables. The configured parent target appears beside each local input reference.

The console also supports `variable trace <name>`. DSDebug redacts assignment
previews when the variable's stored `isSecret` flag is `true`; it does not infer
the flag from iterator sources or copied values. The variable editor supports
**Do not display variable value** for all nine creatable CLM variable types.
Live checks in CLM 26.6.0.2062 confirmed redaction for all nine types, including
an active iterator. An unflagged iterator bound to a flagged Document and copies
into unflagged variables remained visible. The observed cases are recorded in
[`test/fixtures/clm-secret-flags.json`](test/fixtures/clm-secret-flags.json).

Tracing is static analysis, not workflow execution. It recognizes typed
variable references (including collections passed to child workflows),
configured input/output fields, and CLM merge tags such as
`<%#Variable.Name%>`, `<%#XmlVariables.Payload.Root.!Id%>`, and
`<%#System.Date%>`. Tags undergo one HTML4 decode pass; encoded delimiters and
names keep navigation anchored to the original text. Unqualified tags are
attributed only when their root matches a declared variable.
System references are tracked separately from workflow variables with matching names.
Assignment paths and iterator declaration source paths resolve from the first segment. Expression getters
interpret paths, while `Variables[...]` and `XmlVariables[...]` use the entire
key. For-Each Loop selections also use entire iterator names, including dots.
These targets stay distinct through aliases. An imported dotted variable
name does not take ownership of a chooser path belonging to another variable.
Runtime lookups use native invariant, case-insensitive name comparison, matching
the recorded CLM Unicode cases. XML child paths retain their original casing.
Getter prefixes `Variable.`, `XmlVariables.`, and `System.` are interpreted
separately from collection keys. Names that match multiple declarations remain
unresolved. Name matching runs locally and can be retried independently of expression analysis.
The Log step's imported typed values follow its observed text behavior:
bare names are literal, while qualified lookups and merge tags are expanded.
Caret tags such as `<%#^ApproveComments%>` are listed as runtime values,
separately from undeclared workflow variables. Their producing steps and
runtime contents are not inferred.
C# references use Roslyn syntax and symbol binding across expression and helper
code. This distinguishes host calls from user declarations, resolves compiler
constants and stable local aliases, and identifies reads. The CLM context and bare
lookup shorthand are available in the main expression, including its local
functions, but not in Additional Code methods. Out-of-scope uses retain a source
location without a variable association. Lookup delegates must use the context
method; CLM rejects the bare `GetVariableValue` method group.
Expression assignments, compound assignments, and increments retain their
source locations and operation labels under **Unknown**; they do not establish
persisted CLM updates and are excluded from workflow write counts. Built-in
updates of ordinary local copies (such as string concatenation and numeric
increments) do not add workflow effects. Ref aliases, dynamic operations, and
user-defined operators remain unresolved. Field and auto-property updates confined to a local
struct copy do not add workflow effects; mutations of objects referenced by
that copy remain visible. Operations
that fail local binding stay unresolved, without being presented as CLM
validation errors. Mutations and calls involving retrieved values, including
built-in casts and stable aliases, retain their unresolved workflow effects.
Invalid operators and member accesses stay unresolved at the affected use,
including uses inside `checked`/`unchecked` expressions. Value locals are resolved
at each use: later reassignment does not erase an earlier mutation, and replacing
a local with a fresh object does not attribute that object's mutations to the
original variable. Assignment-expression results, literal tuple deconstruction,
and whole-value pattern bindings (including switch statements) retain their
source references. Helper-field and property storage retain unresolved use
locations, without assuming helper execution order or which variable the member
holds. Tuple assignment components are matched to their own target members.
Instance-field aliases retain their receiver's source. Replaced members in struct
locals are tracked per copy at each use, including nullable and conditional access;
updating another instance cannot erase or change that source. Fresh replacements
detach from the original variable, while uncertain replacements retain unresolved
locations. Passing an entire struct copy or calling an instance method retains
only its remaining shared fields; consuming one member does not associate the
operation with its siblings, including after boxing/unboxing and inline casts.
Calls on detached scalar members and readonly scalar fields do not inherit a
neighboring XML field's source. Struct initializers and simple parameterless
local-function and lambda returns preserve established sources, including through
stable delegate aliases and `as` casts. Combined delegates and delegate-container
entries retain unresolved result-use locations instead of assuming an invocation
list or unchanged element. Changed callable targets, more involved bodies, and
executable initializers also retain unresolved locations when their source cannot
be established.
Straight-line delegate replacements are resolved at the use: later assignments
cannot introduce notes on earlier unrelated results. Detached delegate results,
including XML clones, remain detached when stored in a container. A visible
indexer getter returning an unrelated delegate does not inherit its setter input.
Container aliases are resolved at each use: reassigning an alias does not populate
its former array or list. Element assignments, framework `List.Add`/`Insert` and
`AddRange`/`InsertRange`, nested helper population operations, returned container
aliases, and returned delegate arrays retain later
unresolved result-use locations. A helper merely receiving a delegate does not
establish that it stored it. User-defined argument and return conversions do not
establish a container alias.
C# iterator helpers retain their deferred execution: creating an iterator does
not apply its body assignments. Straight-line iterator bodies are followed at
enumeration, including separate iterator instances, successive `MoveNext` calls,
`foreach` bodies, and finalization. Supported LINQ consumers and deferred
pipelines retain this distinction, including constant `Take` limits and early
disposal. `Select` results retain each selector's argument environment, and
`foreach` bindings preserve element conversions. Branch conditions are resolved
only when compiler constant evaluation establishes the result, preserving numeric
promotions and checked contexts. This does not execute user expressions. Selector
effects are ordered between source advances and loop bodies; collection creation
still evaluates before enumeration. Other conditional progress remains unresolved.
Delegate string inspection does not invoke a callback; clearing or
replacing list entries removes the old callback from later established reads.
The execution controls and their separate CLM compiler acceptance results are in
[`expression-deferred-execution.json`](test/fixtures/expression-deferred-execution.json),
[`expression-iterator-ordering.json`](test/fixtures/expression-iterator-ordering.json),
[`expression-iterator-consumers.json`](test/fixtures/expression-iterator-consumers.json), and
[`expression-iterator-projections.json`](test/fixtures/expression-iterator-projections.json).
Scalar copies, including source-defined structs containing only scalar fields,
do not become aliases of the original variable through casts, helper returns,
boxing, or whole-value patterns. Struct copies with shared references retain
those references.
Documented XML DOM projections retain their source; arbitrary property and
indexer getters are treated as calls, and their returned objects are not assumed
to be aliases of the receiver. Source-defined XML overrides, including scalar
getters such as `InnerText`, remain calls when their receiver is widened to a
base type. Known string, array-size, nullable-value, date,
and time property reads remain reads, including when their scalar results are
used directly in another call. Inline chains and local aliases use the same
source boundaries.
`XmlNode.SelectSingleNode` and `SelectNodes` results keep later mutation/call
locations as unresolved sources, without assigning them to a guessed workflow
variable. Clone results do not inherit the original node's variable association.
Computed results preserve invalid-use locations without being treated as
aliases of their inputs. `ref` arguments retain the input reference;
subsequent uses whose source is uncertain have a navigable analysis note.
Unsupported value uses are marked **Unknown**. Ambiguous reassignment, loops,
jumps, and captured changes produce a concrete unresolved-source location
instead of an inferred variable association. Conditional, null-coalescing, and switch-expression aliases
retain their known source alternatives. Later mutations and calls are marked
**Unknown**, with conditional effects explicitly labeled; the tracer does not
select a runtime branch or claim that a source variable was modified.
Configured update targets and output fields remain writes. Stable getter
delegate aliases and `.Invoke()` calls retain the invocation's location.
Getter calls and variable indexers must bind before their targets or access
directions are used; candidate symbols alone are insufficient. Unsupported
uses and targets that cannot be resolved retain their locations without an
invented variable name or direction. Compilation errors are not treated as CLM
validation results: the analysis host models verified variable APIs, including
the distinct `object` and `XmlElement` types of `Variables.Value` and
`XmlVariables.Value`.
Accepted and rejected expressions checked against CLM, together with the
completed Log-step observation, are recorded in
[`test/fixtures/clm-expression-effects.json`](test/fixtures/clm-expression-effects.json).
Type and value-flow compiler observations are recorded in
[`test/fixtures/clm-expression-value-flow.json`](test/fixtures/clm-expression-value-flow.json).
Copy-tracking compiler observations and regression expectations are recorded in
[`test/fixtures/expression-copy-flow.json`](test/fixtures/expression-copy-flow.json).
Scope, initializer, helper-return, and XML-override observations from CLM
26.7.0.2131 are recorded in
[`test/fixtures/clm-expression-source-scope.json`](test/fixtures/clm-expression-source-scope.json).
Delegate-return, scalar-getter, and struct-instance-call compiler observations are
recorded in
[`test/fixtures/clm-expression-callable-effects.json`](test/fixtures/clm-expression-callable-effects.json).
Delegate-storage and inline-copy compiler observations are recorded in
[`test/fixtures/clm-expression-storage-effects.json`](test/fixtures/clm-expression-storage-effects.json).
Container population, reassigned aliases, and XML selection controls are recorded
in [`test/fixtures/clm-expression-container-effects.json`](test/fixtures/clm-expression-container-effects.json).
Copied-member boundaries, delegate ordering, and helper storage regressions are
recorded in [`test/fixtures/clm-expression-boundary-effects.json`](test/fixtures/clm-expression-boundary-effects.json).
Callback replacement and invocation controls, with standalone execution and CLM
compiler observations, are recorded in
[`test/fixtures/expression-callback-invocation.json`](test/fixtures/expression-callback-invocation.json).
These compiler observations do not establish runtime storage or persistence.

Input/output roles and active fields come from the captured CLM designer
contracts. Hidden fields, including descendants of hidden selectors, are
excluded. Conditions compare stored typed selectors, without evaluating their
expressions or ignoring their types. Unsupported rules retain references with
unresolved access. CLM's explicit conditional unsets are applied to a detached
view of the fields; tracing does not change the workflow export.
References in unrecognized fields or nested members remain **Unknown**, including
C# references. Their source locations are retained without assignment previews
or read/write claims in analysis notes.
Unrecognized selector formats and unresolved computed selector names retain a
field location without creating an inferred variable or write. Supported entries
in a selection collection remain available when another entry is unsupported.
Generic computed selectors do not borrow input reads from another activity's
runtime behavior.
Loop counters and iterator source paths are shown as bindings with unresolved
read/write access; the catalog alone does not prove their runtime mutations.
For Loop counter selections use full keys and native name comparison. Its limit
evaluates qualified text and merge tags, including in verified typed wrappers;
bare names and numeric literals do not become variable references. Computed
counter names retain their input references with the final target unresolved.
Rule and Decision operands use their recorded evaluation rules separately.
Both preserve literal entities in typed names and text. Rule treats bare
qualified text as literal; Decision evaluates it as a lookup. Both evaluate
stored right operands on unary conditions, while operands attached to a
condition group itself are ignored. Verified Rule selections with merge tags
retain their input reads and an unresolved target; imported Decision selections
with merge tags remain unresolved because the probes did not establish their
evaluation. Unsupported scalar paths do not borrow an XML path's target rules.
System and local declarations with identical names remain separate, including
their counts and declaration diagnostics.
Decision output destinations and Evaluate an XPath selections use full variable
keys, including dots, with native name comparison and one entity decode pass.
Their prefix rules differ: Decision's scalar formats strip one leading
`XmlVariables.` and then one `Variable.`, while its XML, Iterator and IdList
formats strip only `Variable.`. Direct text has an additional initial
`Variable.` pass; these passes do not remove every repeated prefix.
System and Content formats prefix a local destination name;
they do not become writes to the System namespace. XPath selections retain
their own rules, with unresolved qualified selections left unattributed.
XPath text evaluates qualified lookups and merge tags even in typed wrappers;
a bare variable name remains literal XPath. Verified computed selections retain
their source reads and an unresolved destination note. Expression source or
output selections likewise preserve C# references without guessing the returned
variable name. Unsupported formats remain unresolved.
These distinctions are recorded in
[`test/fixtures/clm-output-xpath-runtime.json`](test/fixtures/clm-output-xpath-runtime.json):
180 activity configurations across eight completed runs, with 638 executed
fields compared against the submitted inputs. The source identity control uses
an XPath output followed by a separate step that verifies its persisted value;
the earlier expression-mutation control did not persist its changes.
JSON/XML conversion uses its own source-name rules: JSON-to-XML reads a path,
while XML-to-JSON selects an entire variable key. Direct names, scalar selectors
and XML selectors preserve their distinct prefix handling. System and Content
selectors address local prefixed names in this activity. Output destinations
use full keys. Their identity also depends on whether the selected declaration
is serialized as `Xml`: conversion then uses separate XML name extraction from
the stored selector. Decision does not make this additional transformation.
Computed source and output
selections retain input reads without guessing the resulting target.
[`test/fixtures/clm-conversion-runtime.json`](test/fixtures/clm-conversion-runtime.json)
records five completed runs with 268 mapped conversion steps and 1,383 captured
configuration fields checked against submitted inputs. Two encoded-prefix cases
without a runtime activity mapping in the initial monitor capture are recorded
as unmapped; both were rerun with mapped configurations and observed outputs.
Resource Variable and Find User have separate input rules. Resource Variable's
direct typed selections use local names across all nine serialized types;
verified qualified text and merge tags retain their input reads. Find User's
qualified text and tags also evaluate in typed wrappers, while bare typed names
remain unresolved rather than being asserted as variable reads. Participant
entries do not inherit the direct field's entity decoding or computed-selection
behavior. Unsupported nested formats and dotted selections retain a field link
without inventing a target. These input rules are recorded in
[`test/fixtures/clm-user-runtime.json`](test/fixtures/clm-user-runtime.json), with
111 user-lookup steps across three completed runs and 452 executed configuration
fields compared with submitted inputs. The dotted output setup did not populate
its control and is not used to infer full-key source lookup behavior. This
verification does not establish participant behavior in task and notification
activities.
Output verification is recorded separately in
[`test/fixtures/clm-user-output-runtime.json`](test/fixtures/clm-user-output-runtime.json).
Resource Variable writes a path, while Find User selects a full key, including
dots. Both preserve native name matching and the verified prefix passes.
Find User's System and Content formats select local prefixed names; the
corresponding Resource Variable formats remain unresolved because the controls
did not establish their targets. Computed destinations retain proven input
reads and a linked unresolved destination. Conversion's XML destination lookup
uses the selected declaration's serialized type and updates when that type
changes. Five completed runs cover 259 mapped output steps and 1,042 captured
configuration fields, including separate controls for destination types,
repeated prefixes, and persisted XML values in both conversion directions.

HTTP Client's three outputs use separate, observed extraction rules. Response
bodies use the selector's format; changing the destination declaration to XML
does not add an extra prefix pass. Status-code outputs use ordinary name
extraction, while response-header outputs use XML name extraction. All three
select full keys, including dotted names, and preserve native name matching,
one entity-decode pass, and local System/Content prefixes. Verified computed
selectors retain their input reads with the final destination unresolved.
Direct String status/header destinations use their respective extraction rules;
direct String body destinations remain unresolved after an isolated publication
rejection. All three output fields accept expressions. Their C# source reads are
traced while the returned destination remains unresolved. Other unverified
formats stay unresolved. Extra metadata does not inherit an output's write role.
[`test/fixtures/clm-http-output-runtime.json`](test/fixtures/clm-http-output-runtime.json)
records 13 completed runs with 126 mapped HTTP steps and 1,552 compared fields.
Large XML values are checked through CLM's XML viewer endpoint rather than the
monitor tree's shortened display. Rejected publications and a run of the prior
revision are excluded from runtime evidence. These checks establish the tested
HTTP output selectors; other generic activity handlers still require runtime
verification.

HTTP request bodies, URLs, methods, protocol versions, and encoding fields
evaluate qualified text, merge tags, and expressions. A bare name inside a typed
Variable wrapper is text, not evidence of a variable read. The request-body
controls cover all nine serialized selector types. The other five fields have
String-selector controls; other imported selector types remain unresolved.
Header names and values use primitive strings, including qualified names and
merge tags. Typed objects and expression wrappers inside header entries stay
unresolved. Top-level text decodes one HTML entity layer; header strings retain
their encoded spelling. Separate populated header controls verify literal
entity-spelled lookup names through monitor comparisons.
[`test/fixtures/clm-http-input-runtime.json`](test/fixtures/clm-http-input-runtime.json)
records five completed runs with 142 mapped HTTP steps and 1,720 compared fields,
using unauthenticated public echo requests with synthetic markers. These checks
do not establish authentication fields or App Center connection behavior.

Workflow kickoff selections use a separate lookup from the variables-to-pass
collection. Bare kickoff names select full XML keys, including dots, with native
case/Unicode matching and one HTML decode pass. All nine serialized selector
types have positive bare-name, qualified-text and merge-tag controls;
System/Content wrappers do not add a namespace here. Direct String selections
and expressions also have positive controls. Computed selections retain source
reads with the eventual kickoff target unresolved. Other imported formats remain
unresolved.
[`test/fixtures/clm-workflow-kickoff-runtime.json`](test/fixtures/clm-workflow-kickoff-runtime.json)
records six completed parent runs and 71 linked child instances, with 956
configuration fields compared. Each child is linked by its parent's activity
history and checked against the published revision UID. Seventeen earlier
launches hit CLM's workflow-start rate limit; separate successful runs establish
their behavior, while the rejected-launch evidence remains recorded.
A baseline verified that local changes to the passed text and XML copies did
not alter their parent values; this does not establish copy behavior for every
variable type.

The variables-to-pass collection has different rules: supported entries select
full local keys with native name matching and preserve nested HTML entities.
Merge tags have positive controls for String, Number, Date, User, Xml, Iterator
and IdList selectors. Qualified text does not borrow kickoff's evaluation rules.
System/Content selections, encoded tags, collection expressions and other
unverified shapes remain unresolved. Collection expressions retain their C#
references under **Unknown**. The two completed parent runs and 49 linked child
instances in [`test/fixtures/clm-workflow-variables-runtime.json`](test/fixtures/clm-workflow-variables-runtime.json)
compare 560 configuration fields. Seven invocations failed before a child was
started; those failures do not establish successful source evaluation.

Update Parent Variable inputs have separate controls in
[`test/fixtures/clm-parent-update-runtime.json`](test/fixtures/clm-parent-update-runtime.json).
The completed parent/child run covers 29 input cases and compares 195 fields.
Content inputs select full keys; verified XML/Iterator/IdList inputs select XML
paths. Qualified String text, merge tags and expressions retain verified source
reads, and nested typed names preserve entity text. An XML selection that names
a declared scalar stays unresolved. Unverified scalar paths, qualified typed
names and encoded evaluations also stay unresolved. These controls cover input
behavior and simple parent targets; parent-target normalization and additional
input formats still need verification.

Identity comparisons record booleans rather than personal values. Configured
write counts do not promise a successful update or a particular stored value.
CSV assignments identify the selected field rather than presenting its name as
the assigned value. Missing XML display metadata is labeled XML without guessing
a more specific type. Connecting paths show graph structure, not execution order,
branch feasibility, or which write reaches a read. Counts describe configured
references, including references in helpers and branches that may not execute.

While expressions are being analyzed, the panel shows progress. An analyzer
failure offers retry and does not substitute heuristic results. The console uses
the same compiler results. Analysis is cached by exact expression and helper
source; edits, undo, and workflow switching cannot reuse results for different code.

The tracer was compared with the authenticated CLM UAT designer
`26.6.0.2062` on October 20, 2026. The regression fixture at
`test/fixtures/clm-tracer-contracts.json` contains synthetic values generated
by the live variable tree and chooser, five expression examples accepted by
CLM's compiler, and the catalog's 76 output and 21 input variable fields.
Caret syntax was also checked against an existing saved 32-cell test workflow.
That export produced 43 references, including 22 merge-tag references (eight
of them caret references), and an analysis note for an empty
`GetVariableValue("")` lookup.
The checks recovered six previously missed merge-tag references in the
bundled workflow, including two in HTML-encoded message bodies.

The field catalog was rechecked against CLM `26.7.0.2148` on October 26, 2026
(October 27 UTC), including its App Center HTTP connection fields. The shared
settings/tracer predicate evaluator matches 586 live Inspector results in
`test/fixtures/clm-field-predicates.json`. Visibility and conditional unsets were
also verified by rendering 12 detached CLM cells, recorded in
`test/fixtures/clm-field-visibility.json`. Those checks did not modify a workflow.
The 18 distinct selector defaults used by visibility rules were also checked
with CLM's actual radio/dropdown controls in isolation, recorded in
`test/fixtures/clm-field-defaults.json`. This confirms their serialized defaults;
it does not establish every interaction between conditional controls.
Nine further cases using the actual selector and dependent controls are recorded
in `test/fixtures/clm-selector-normalization.json`. They verify that a selector
normalizing and showing its dependent field again does not restore a variable
selection already cleared by CLM.
Runtime dropdowns whose choices are absent from the capture display their stored
selection read-only; their expression editor remains available when the CLM
contract supports expressions.

The analyzer and local expression validator also include CLM's final statement
terminator without changing the stored source. Thirteen live compiler cases in
`test/fixtures/clm-expression-terminators.json` cover an omitted final semicolon,
trailing comments and newlines, internal syntax errors, and Additional Code.
Trace locations continue to refer to the original source.

`test/fixtures/clm-reference-paths.json` records 20 live name-validation cases
and nine chooser resolutions. `test/fixtures/clm-reference-runtime.json` records
a completed CLM `26.7.0.2148` workflow with synthetic values, 18 expression
lookups, and 15 merge tags. The run distinguishes getter paths from collection
keys and verifies the getter's system `Date` behavior. Twelve tags expanded;
the three names containing `%` stayed literal even though CLM accepted those
variable names. Those tags remain unresolved in the tracer rather than being
counted as reads. The test workflow only initializes values, logs observations,
and finishes; it has no notification or external-service steps.

`test/fixtures/clm-name-and-merge-runtime.json` records the subsequent namespace,
case, Unicode, encoding, and imported Log-value probes. It retains each observed
step outcome and run status, including the deliberately failing path probes and
the last run's still-executing status at capture. These observations establish
the listed cases; they are not a claim of exhaustive CLM runtime equivalence.

`test/fixtures/clm-assignment-runtime.json` records assignment and Log probes
from seven further revisions. Bare qualified text in these fields is evaluated;
a typed assignment selection uses its own namespace and path. Assignment sources
and destinations follow the observed case and Unicode name matching. XML child
assignments can replace the child element with text, so the tracer shows the
configured write and input without predicting the resulting XML. Unsupported
selection shapes remain unresolved and link to their source field. The fixture
retains failed steps and per-run status; its executed configurations were checked
against the requested inputs (96 fields, no differences).

CLM's client includes a native variable search that sends
definition/version/revision identifiers to its search service and presents
matching step names. In this account, that service returned the Premium
Features page, so its result coverage could not be compared. DSDebug provides
analysis of the currently loaded export and local edits, read/write
classification, exact field locations, XML-path filtering, and graph
highlighting. The initial catalog comparison inspected a new draft and a saved
test workflow without executing them; the subsequent synthetic runtime checks
are recorded separately.
Cross-workflow execution and runtime value history remain outside this
static tracer.

All nine types in the live CLM **Create a Variable** menu are covered by
`test/fixtures/clm-variable-types.json`. This fixture uses detached objects
from CLM's variable factory, chooser serializer, schema-path generator, and
merge-tag formatter. It also includes internal System and Content types,
the six default built-ins, and renamed incoming content.

| CLM type | Tracer behavior |
| --- | --- |
| Text | Typed references, merge tags, reads, and assignments |
| Number | References and assignments; For Loop counter bindings remain visible |
| Date | References and assignments; date values are not evaluated |
| Actor | Whole actor and profile paths, including `Email` and `Uid` |
| Document | XML metadata paths under `Documents.Document`, including whole-variable assignments |
| Folder | XML metadata paths under `Folders.Folder` |
| Custom XML | Element and `.!attribute` paths; parent-path access is retained when filtering children |
| ID List | The `IdList` reference type and collections passed to child workflows |
| Iterator | Iterator references, For Each usage, source paths, and links between nested iterators |
| System / Content | Internal typed references and their generated merge-tag formats |

Iterator source bindings appear in Start with unresolved read/write access, a
distinct source label and their exact declaration location. Follow
**Trace source** or **Trace iterator** to navigate the dependency in either
direction. Source names use the observed native case and Unicode comparison;
XML child casing and the stored source spelling are preserved. Missing sources
and cycles produce analysis notes after name matching completes. The tracer
does not project writes through iterators or infer a current item, iteration
count, parallel-loop ordering, or runtime XML contents.
An iterator's own `isSecret` flag controls its assignment previews; the flag
does not propagate from its source variable.

`test/fixtures/clm-iterator-runtime.json` records 63 configurations across six
completed CLM runs, with 203 executed fields compared against the submitted
inputs. It distinguishes full iterator selection keys from source paths, and
records differences between text and typed XML selections. Selections decode
HTML entities once; source paths retain literal entities. Verified merge-tag
inputs remain traceable when the resulting iterator name is dynamic, with the
target unresolved. Unsupported imported selection formats remain unresolved.
The fixture preserves a failed setup expression separately from its validated
replacement, and uses a variable snapshot where history text alone cannot
distinguish a Unicode name from a literal entity name. These probes establish
selection behavior, not every loop effect or iteration order.

`test/fixtures/clm-loop-effects-runtime.json` records four further completed
runs, with 171 executed fields compared against submitted inputs. These cover
iterator advancement, exhaustion, reentry and edits, plus 47 number-loop
configurations. Log expressions were compiled separately. The observations
keep CLM's step history separate from subsequent variable values: selecting an
imported `Variable.CounterFull` counter left that key at `0` and created
`CounterFull` with `1`. The tracer therefore preserves selection identities
without turning these bindings into write claims. Editing the iterator's current
child left its source XML unchanged in the tested run; no write-through is inferred.

`test/fixtures/clm-condition-runtime.json` records 122 Rule and Decision
configurations across six completed CLM runs, with 256 executed fields compared
against submitted inputs. Distinct values distinguish literal entity names,
native name matching, text lookups and XML paths. Missing right operands establish
that unary conditions still evaluate them. Step history is retained separately
because its displayed encoding can obscure the stored variable name. Preliminary
rejected candidates provide no evidence of expression runtime behavior.

Incoming content is identified by CLM's `isContent` flag, so a renamed
`Params` remains recognizable. Stored built-in and value-editing flags are
shown without inventing producing steps. An export lacking `displayType`
falls back to its serialized type; an unrecognized future type remains
visible with an analysis note.
These distinctions follow the live designer and Docusign's
[variable type reference](https://support.docusign.com/s/document-item?_LANG=enus&bundleId=yks1643320936212&language=ko&topicId=ref34fe83d1-1d73-4e4e-9685-283c759b8526.html).
The tests cover static reference compatibility, not successful execution
of every type or every workflow in CLM.

Run the unit tests with `pnpm test`. For the tracer's browser regression test,
install Chromium or Chrome and run `pnpm run test:tracer-ui`. On systems where
the browser is not in a standard Linux location, set
`CHROMIUM_EXECUTABLE_PATH` to its executable. This builds the app, starts a
temporary local server, and checks tracing, filtering, exports, navigation,
undo, and preservation of the original workflow.
Run `pnpm run test:ui` for both the tracer and multi-workflow browser checks,
including history isolation, tab navigation, duplicate files, import errors,
closing changed tabs, and the compact header.

Create a production build with:

```sh
pnpm run build
```

Audit settings-pane coverage against the bundled fresh-step and exported
template data with:

```sh
pnpm run report:field-parity
pnpm run report:editor-contract-parity
```

The report checks fresh-step definitions, bundled templates, and every
workflow export under `data/`. It reports exported JSON wrapper evidence
separately from the authenticated Workflow Designer presentation contract.
The editor-contract report checks all captured activity properties, control
types, modal fields, visibility rules, and rich-text fields. A presentation
contract proves editor behavior, but does not override the serialized wrapper
captured by a fresh drag or import. Those serialization variants are reported
separately. Activities unavailable under the connected tenant's licenses
remain marked `needs-fresh-drag-export`; activity names and wrappers are never
inferred from display labels.

The official Docusign University lesson for **Use AI Data Insights** also
confirms that its Document input selects the agreement to process and that
its Output stores the extraction result in a new or existing XML variable.
The parity report records this as editor-behavior evidence only; it still
requires a fresh-drag export before adding an activity name or serialized
wrappers to `StepData.js`.

Verify additional workflow exports without uploading or modifying them:

```sh
pnpm run verify:clm-export /path/to/workflow.json
```

The verifier reports activity names, property names, and wrapper types only;
it does not print field values. Exact fields, expression variants, imported
wrapper variants, managed fields, and fallback fields are reported
separately. Imported wrappers always take precedence. Neither command
rewrites `StepData.js`, `templateData.js`, or imported workflow data.

### Capture the authenticated designer catalog safely

An authorized CLM user can capture the activity models loaded by Workflow
Designer without sharing credentials or tenant data:

1. Open browser developer tools and select the **Network** panel.
2. Filter for `getDesignerPresentation`, then reload Workflow Designer.
3. Select the request and use **Copy response**. Save only that JSON response
   to a local file. Do not export a HAR; HAR files can contain cookies,
   authorization headers, and unrelated tenant traffic.
4. Inspect the response locally without writing another file:

```sh
pnpm run capture:clm-catalog /path/to/getDesignerPresentation.json
```

The command locates encoded response wrappers, extracts only each activity's
presentation contract, matches unresolved licensed display labels, and
reports field names and wrapper types without printing field values. It does
not contact the tenant or modify `StepData.js`.

After reviewing the report, write the minimal lossless capture to a new file:

```sh
pnpm run capture:clm-catalog \
  /path/to/getDesignerPresentation.json \
  --output /path/to/designer-presentation.capture.json
```

The output uses exclusive creation and will not overwrite an existing file.
If credential-like keys, email addresses, or URLs containing query values are
detected inside the retained models, output is blocked and only their JSON
paths are reported. Remove those values from the source capture when
possible. `--allow-sensitive` exists only for an explicitly reviewed,
local-only capture.

## Optional CLM tenant catalog

The editor works without tenant access. Imported forms, templates, metadata,
documents, folders, and workflow references are preserved and can be reused.

To enable explicit **Search Tenant** actions, configure a server-side catalog
bridge:

```sh
cp .env.example .env.local
```

Set `DSDEBUG_CLM_CATALOG_URL` to an HTTPS endpoint and optionally set
`DSDEBUG_CLM_CATALOG_TOKEN`. The token is read only by the Next.js API route
and is never sent to the browser.

The bridge receives:

```text
GET {DSDEBUG_CLM_CATALOG_URL}?kind=form&query=contract
Authorization: Bearer {DSDEBUG_CLM_CATALOG_TOKEN}
```

Supported `kind` values are `document`, `folder`, `form`,
`documentAttribute`, `metadataGroup`, `esignatureTemplate`, `workflow`,
`participant`, `taskGroup`, and `group`.
It must return the exact reference object expected inside the corresponding
exported SpringCM field:

```json
{
  "items": [
    {
      "label": "Contract Intake",
      "reference": {
        "type": "Guid",
        "value": "tenant-provided-reference"
      }
    }
  ]
}
```

DSDebug does not translate or synthesize `reference`; it inserts a cloned copy
unchanged. This lets an account-specific CLM adapter handle OAuth, site
domains, permissions, paging, and the tenant's actual serialized reference
shape.

Workflow Designer's web-service control can use either the authenticated
tenant endpoints or a server-side bridge. The bridge supports listing WSDLs,
loading their methods, and consuming a new WSDL while preserving CLM's exact
`wsdlId`, `methodName`, and `methodParameters` structure. Configuration is
documented in `.env.example`; credentials remain server-side.

### Authenticated contract and runner probes

The local probes use an already-authenticated Chromium debugging session.
They do not accept passwords or authentication tokens. Admin probes retain
field names, control types, route shapes, and endpoint query-key names while
discarding field values:

```sh
pnpm run probe:clm-admin-contracts
```

The parity runner is restricted to published workflows whose names begin
with `DSDebug Parity`. Scenarios must explicitly declare `safe: true`, and
the runner can inspect the Start contract, execute a scenario, and normalize
the resulting CLM instance:

```sh
pnpm run clm:parity-runner list
pnpm run clm:parity-runner inspect --definition <definition-uid>
pnpm run clm:parity-runner run --scenario <scenario.json>
```

The runner compares an optional `expect.status` and exits unsuccessfully when
the observed terminal status differs. It does not execute arbitrary tenant
workflows.

## CLM expression compiler

DocuSign CLM expressions are C# and Workflow Designer validates them with a
server-side compiler before saving. DSDebug includes a .NET 10/Roslyn compiler
in `services/clm-expression-compiler`. Start it with a local .NET 10 SDK:

```sh
pnpm run compiler:run
```

Or run it in a container:

```sh
docker compose -f compose.compiler.yml up --build
```

`DSDEBUG_CLM_EXPRESSION_URL` defaults in `.env.example` to the local compiler.
The editor posts the exact expression value:

```json
{
  "code": "return GetVariableValue(\"ContractName\");",
  "returnType": "System.Object",
  "additionalCode": ""
}
```

The compiler recreates CLM's expression host shape, including
`GetVariableValue(string)`, C# 14 syntax and CLM's restricted namespace list.
It returns Roslyn diagnostics using expression-relative line and column
numbers. It performs compilation only; it never loads or executes the emitted
code.

The same API contract can point to an authorized tenant compiler when exact
tenant-version validation is required. A bearer token can be provided with
`DSDEBUG_CLM_EXPRESSION_TOKEN`. Direct tenant connections may instead use the
server-only `DSDEBUG_CLM_EXPRESSION_COOKIE` and
`DSDEBUG_CLM_EXPRESSION_CSRF_TOKEN` settings. None of these values are exposed
through client-side environment variables. If no compiler is reachable, the
Expression Builder does not silently save unvalidated C#.

## Scope

This repository is a workflow visualization and authoring tool, not a hosted
DocuSign CLM service. Workflow definitions remain client-side by default. The
optional tenant catalog, web-service, and expression compiler routes proxy
only explicit requests and keep their credentials server-side. Authenticated
probe and runner scripts operate only through a browser session opened by the
user and do not store credentials.
