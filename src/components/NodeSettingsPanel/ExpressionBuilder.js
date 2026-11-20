import { readServiceResponse, serviceErrorMessage } from '../../utils/serviceErrors';
import { useMemo, useRef, useState } from 'react';
import {
    Box,
    Button,
    Dialog,
    Flex,
    IconButton,
    NativeSelect,
    Portal,
    Text,
    Textarea,
} from '@chakra-ui/react';
import { FiSettings } from 'react-icons/fi';
import { useWorkflowMetadata } from '../../contexts/NodeContext';
import {
    expressionSystemValues,
    normalizeExpressionPayload,
} from '../../utils/expressionValue';
import { flattenVariableSelections } from '../../utils/variableSchema';
import { FieldAnchor, useFieldPath } from './FieldNavigation';

export default function ExpressionBuilder({
    label,
    value,
    onSave,
    onClear,
    valuePath = '',
}) {
    const field = useFieldPath();
    const expressionPath = [field.path, valuePath].filter(Boolean).join('.');
    const { definedVariables } = useWorkflowMetadata();
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        normalizeExpressionPayload(value)
    );
    const [output, setOutput] = useState('');
    const [compiling, setCompiling] = useState(false);
    const editorRef = useRef(null);
    const isExpression = value?.type === 'Expression';
    const expressionValue = isExpression ? value.value : value;
    const variableSelections = useMemo(
        () => flattenVariableSelections(definedVariables || []),
        [definedVariables]
    );

    const openBuilder = () => {
        setDraft(normalizeExpressionPayload(expressionValue));
        setOutput('');
        setOpen(true);
    };

    const close = () => {
        setOpen(false);
        setOutput('');
    };

    const insertReference = (name) => {
        if (!name) return;
        const editor = editorRef.current;
        const insertion = `GetVariableValue("${name}")`;
        const start = editor?.selectionStart ?? draft.code.length;
        const end = editor?.selectionEnd ?? start;
        const nextCode =
            draft.code.slice(0, start) +
            insertion +
            draft.code.slice(end);
        setDraft((current) => ({ ...current, code: nextCode }));
        requestAnimationFrame(() => {
            if (!editor) return;
            const cursor = start + insertion.length;
            editor.focus();
            editor.setSelectionRange(cursor, cursor);
        });
    };

    const save = async () => {
        if (draft.code === '') {
            onClear?.();
            close();
            return;
        }

        setCompiling(true);
        setOutput('');
        try {
            const response = await fetch('/api/clm/expression', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(draft),
            });
            const payload = await readServiceResponse(response, 'EXPRESSION_UNAVAILABLE');
            if (payload.configured !== true) {
                setOutput(
                    serviceErrorMessage(null, 'EXPRESSION_UNAVAILABLE')
                );
                return;
            }
            if (payload.success !== true && payload.success !== false) {
                setOutput(serviceErrorMessage(null, 'EXPRESSION_UNAVAILABLE'));
                return;
            }
            if (payload.success === false) {
                setOutput(
                    payload.output ||
                        'The expression did not compile.'
                );
                return;
            }
            onSave(draft);
            close();
        } catch (error) {
            setOutput(
                serviceErrorMessage(error, 'EXPRESSION_UNAVAILABLE')
            );
        } finally {
            setCompiling(false);
        }
    };

    return (
        <>
            <IconButton
                aria-label={`Open ${label} expression builder`}
                data-field-owner={field.owner}
                data-field-editor={isExpression ? expressionPath : undefined}
                title="Expression Builder"
                size="xs"
                variant="ghost"
                color={isExpression ? 'blue.500' : 'gray.500'}
                onClick={openBuilder}
            >
                <FiSettings />
            </IconButton>
            <Dialog.Root
                open={open}
                onOpenChange={({ open: nextOpen }) => {
                    if (!nextOpen) close();
                }}
                size="xl"
                placement="center"
                scrollBehavior="inside"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content data-field-owner={field.owner} data-field-path={expressionPath} data-field-dialog={expressionPath} tabIndex={-1}>
                            <Dialog.Header>
                                <Dialog.Title>
                                    Expression Builder
                                </Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Flex direction="column" gap={4}>
                                    <Text>
                                        You may write your own C# code
                                        here. Any errors and messaging
                                        will be displayed in the Output
                                        Section.
                                    </Text>
                                    <Box>
                                        <Text
                                            as="label"
                                            display="block"
                                            fontWeight="semibold"
                                            mb={1}
                                        >
                                            C# Input
                                        </Text>
                                        <Textarea
                                            data-field-owner={field.owner}
                                            data-field-path={`${expressionPath}.code`}
                                            ref={editorRef}
                                            aria-label={`${label} C# expression`}
                                            value={draft.code}
                                            minH="14rem"
                                            resize="vertical"
                                            fontFamily="mono"
                                            whiteSpace="pre"
                                            onChange={(event) =>
                                                setDraft((current) => ({
                                                    ...current,
                                                    code: event.target.value,
                                                }))
                                            }
                                        />
                                    </Box>
                                    <Flex gap={2} wrap="wrap">
                                        <NativeSelect.Root
                                            width="min(100%, 18rem)"
                                        >
                                            <NativeSelect.Field
                                                aria-label="Insert workflow variable"
                                                value=""
                                                onChange={(event) =>
                                                    insertReference(
                                                        event.target.value
                                                    )
                                                }
                                            >
                                                <option value="">
                                                    Insert variable…
                                                </option>
                                                {variableSelections.map(
                                                    (selection) => (
                                                        <option
                                                            key={
                                                                selection.value
                                                            }
                                                            value={
                                                                selection.value
                                                            }
                                                        >
                                                            {
                                                                selection.label
                                                            }
                                                        </option>
                                                    )
                                                )}
                                            </NativeSelect.Field>
                                            <NativeSelect.Indicator />
                                        </NativeSelect.Root>
                                        <NativeSelect.Root
                                            width="min(100%, 18rem)"
                                        >
                                            <NativeSelect.Field
                                                aria-label="Insert system value"
                                                value=""
                                                onChange={(event) =>
                                                    insertReference(
                                                        event.target.value
                                                    )
                                                }
                                            >
                                                <option value="">
                                                    Insert system value…
                                                </option>
                                                {expressionSystemValues.map(
                                                    (item) => (
                                                        <option
                                                            key={item.value}
                                                            value={item.value}
                                                        >
                                                            {item.label}
                                                        </option>
                                                    )
                                                )}
                                            </NativeSelect.Field>
                                            <NativeSelect.Indicator />
                                        </NativeSelect.Root>
                                    </Flex>
                                    <Button
                                        alignSelf="flex-start"
                                        variant="outline"
                                        onClick={() => {
                                            setDraft((current) => ({
                                                ...current,
                                                code: '',
                                            }));
                                            setOutput('');
                                            editorRef.current?.focus();
                                        }}
                                    >
                                        Clear
                                    </Button>
                                    {draft.additionalCode && (
                                        <FieldAnchor path={[valuePath, 'additionalCode'].filter(Boolean).join('.')}>
                                            <Text
                                                fontWeight="semibold"
                                                mb={1}
                                            >
                                                System Function(s)
                                            </Text>
                                            <Box
                                                as="pre"
                                                borderWidth="1px"
                                                p={3}
                                                overflowX="auto"
                                                whiteSpace="pre-wrap"
                                                fontFamily="mono"
                                            >
                                                {draft.additionalCode}
                                            </Box>
                                        </FieldAnchor>
                                    )}
                                    <Box>
                                        <Text
                                            fontWeight="semibold"
                                            mb={1}
                                        >
                                            Output
                                        </Text>
                                        <Box
                                            aria-live="polite"
                                            borderWidth="1px"
                                            minH="5rem"
                                            p={3}
                                            whiteSpace="pre-wrap"
                                            fontFamily="mono"
                                            color={
                                                output
                                                    ? 'red.600'
                                                    : 'inherit'
                                            }
                                        >
                                            {output}
                                        </Box>
                                    </Box>
                                </Flex>
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    loading={compiling}
                                    onClick={save}
                                >
                                    Save
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={close}
                                >
                                    Cancel
                                </Button>
                            </Dialog.Footer>
                        </Dialog.Content>
                    </Dialog.Positioner>
                </Portal>
            </Dialog.Root>
        </>
    );
}
