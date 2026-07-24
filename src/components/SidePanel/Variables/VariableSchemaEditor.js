import { useMemo, useState } from 'react';
import {
    Box,
    Button,
    Dialog,
    Field,
    Flex,
    Input,
    NativeSelect,
    Portal,
    Text,
    Textarea,
} from '@chakra-ui/react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import TenantCatalogSearch from '../../NodeSettingsPanel/TenantCatalogSearch';

const createGuid = () =>
    globalThis.crypto?.randomUUID?.() ||
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(
        /[xy]/g,
        (character) => {
            const random = Math.floor(Math.random() * 16);
            return (
                character === 'x'
                    ? random
                    : (random & 0x3) | 0x8
            ).toString(16);
        }
    );

const createRootSchema = () => ({
    nodes: [
        {
            name: 'Root',
            type: 'element',
            dataType: 'string',
            guid: createGuid(),
            isRoot: true,
        },
    ],
});

const findNode = (nodes, guid) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
        if (node.guid === guid) return node;
        const nested = findNode(node.nodes, guid);
        if (nested) return nested;
    }
    return null;
};

const mapNodes = (nodes, guid, update) =>
    (Array.isArray(nodes) ? nodes : []).map((node) => {
        if (node.guid === guid) return update(node);
        if (!Array.isArray(node.nodes)) return node;
        return {
            ...node,
            nodes: mapNodes(node.nodes, guid, update),
        };
    });

const removeNode = (nodes, guid) =>
    (Array.isArray(nodes) ? nodes : [])
        .filter((node) => node.guid !== guid)
        .map((node) => {
            if (!Array.isArray(node.nodes)) return node;
            const children = removeNode(node.nodes, guid);
            if (children.length > 0) {
                return { ...node, nodes: children };
            }
            const leaf = { ...node };
            delete leaf.nodes;
            return {
                ...leaf,
                type: leaf.type || 'element',
                dataType: leaf.dataType || 'string',
            };
        });

const getParent = (nodes, guid, parent = null) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
        if (node.guid === guid) return parent;
        const nested = getParent(node.nodes, guid, node);
        if (nested) return nested;
    }
    return null;
};

const SchemaTree = ({
    nodes,
    selectedGuid,
    onSelect,
    depth = 0,
}) =>
    (Array.isArray(nodes) ? nodes : []).map((node) => (
        <Box key={node.guid || `${depth}-${node.name}`}>
            <Button
                width="100%"
                justifyContent="flex-start"
                variant={
                    node.guid === selectedGuid
                        ? 'subtle'
                        : 'ghost'
                }
                size="sm"
                paddingLeft={`${depth * 1.25 + 0.5}rem`}
                onClick={() => onSelect(node.guid)}
            >
                {node.type === 'attribute' ? '@' : ''}
                {node.name || 'Unnamed node'}
            </Button>
            <SchemaTree
                nodes={node.nodes}
                selectedGuid={selectedGuid}
                onSelect={onSelect}
                depth={depth + 1}
            />
        </Box>
    ));

const dataTypes = [
    'string',
    'integer',
    'long',
    'double',
    'decimal',
    'date',
    'time',
    'dateTime',
    'boolean',
    'base64binary',
];

export default function VariableSchemaEditor({
    schema,
    displayType,
    onSave,
}) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        structuredClone(
            schema && Object.keys(schema).length
                ? schema
                : createRootSchema()
        )
    );
    const [selectedGuid, setSelectedGuid] = useState('');
    const [error, setError] = useState('');
    const [xml, setXml] = useState('');
    const [importing, setImporting] = useState(false);
    const selected = useMemo(
        () => findNode(draft.nodes, selectedGuid),
        [draft, selectedGuid]
    );

    const openEditor = () => {
        const next = structuredClone(
            schema && Object.keys(schema).length
                ? schema
                : createRootSchema()
        );
        setDraft(next);
        setSelectedGuid(next.nodes?.[0]?.guid || '');
        setError('');
        setXml('');
        setOpen(true);
    };
    const importSchema = async (body) => {
        setImporting(true);
        setError('');
        try {
            const response = await fetch('/api/clm/schema', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(
                    payload.error ||
                        'Unable to import the variable schema.'
                );
            }
            if (payload.configured !== true) {
                throw new Error(
                    'Authenticated CLM schema import is not configured.'
                );
            }
            setDraft(structuredClone(payload.schema));
            setSelectedGuid(
                payload.schema?.nodes?.[0]?.guid || ''
            );
        } catch (importError) {
            setError(
                importError instanceof Error
                    ? importError.message
                    : 'Unable to import the variable schema.'
            );
        } finally {
            setImporting(false);
        }
    };
    const updateSelected = (update) => {
        setDraft((current) => ({
            ...current,
            nodes: mapNodes(
                current.nodes,
                selectedGuid,
                update
            ),
        }));
    };
    const addChild = () => {
        if (!selected || selected.type === 'attribute') return;
        const child = {
            name: '',
            type: 'element',
            dataType: 'string',
            guid: createGuid(),
        };
        updateSelected((node) => {
            const next = {
                ...node,
                nodes: [...(node.nodes || []), child],
            };
            delete next.type;
            delete next.dataType;
            return next;
        });
        setSelectedGuid(child.guid);
    };
    const deleteSelected = () => {
        if (!selected || selected.isRoot) return;
        const parent = getParent(draft.nodes, selectedGuid);
        setDraft((current) => ({
            ...current,
            nodes: removeNode(current.nodes, selectedGuid),
        }));
        setSelectedGuid(parent?.guid || draft.nodes?.[0]?.guid || '');
        setError('');
    };
    const validate = () => {
        if (!selected) return true;
        if (!String(selected.name || '').trim()) {
            setError('Node name is required.');
            return false;
        }
        const parent = getParent(draft.nodes, selected.guid);
        const siblings = parent?.nodes || draft.nodes || [];
        if (
            siblings.some(
                (node) =>
                    node.guid !== selected.guid &&
                    node.type === selected.type &&
                    String(node.name).toLowerCase() ===
                        String(selected.name).toLowerCase()
            )
        ) {
            setError(
                'Element and attribute names must be unique within their parent.'
            );
            return false;
        }
        setError('');
        return true;
    };

    return (
        <>
            <Button size="sm" variant="outline" onClick={openEditor}>
                Edit Schema
            </Button>
            <Dialog.Root
                open={open}
                onOpenChange={({ open: nextOpen }) =>
                    setOpen(nextOpen)
                }
                size="xl"
                placement="center"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content>
                            <Dialog.Header>
                                <Dialog.Title>
                                    Variable Schema
                                </Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Box
                                    borderWidth="1px"
                                    p={3}
                                    mb={4}
                                >
                                    <Text
                                        fontWeight="semibold"
                                        mb={2}
                                    >
                                        Import Schema
                                    </Text>
                                    <Textarea
                                        aria-label="Paste XML schema source"
                                        value={xml}
                                        placeholder="Paste XML"
                                        minH="7rem"
                                        onChange={(event) =>
                                            setXml(
                                                event.target.value
                                            )
                                        }
                                    />
                                    <Flex gap={2} mt={2}>
                                        <Button
                                            size="sm"
                                            loading={importing}
                                            disabled={!xml.trim()}
                                            onClick={() =>
                                                importSchema({
                                                    action: 'xml',
                                                    xml,
                                                })
                                            }
                                        >
                                            Import Pasted XML
                                        </Button>
                                        <Input
                                            aria-label="Upload XML schema source"
                                            type="file"
                                            accept=".xml,text/xml,application/xml"
                                            size="sm"
                                            onChange={async (
                                                event
                                            ) => {
                                                const file =
                                                    event.target
                                                        .files?.[0];
                                                if (!file) return;
                                                const fileXml =
                                                    await file.text();
                                                setXml(fileXml);
                                                await importSchema({
                                                    action: 'xml',
                                                    xml: fileXml,
                                                });
                                            }}
                                        />
                                    </Flex>
                                    {['Document', 'Folder'].includes(
                                        displayType
                                    ) && (
                                        <Box mt={3}>
                                            <Text
                                                fontSize="sm"
                                                mb={1}
                                            >
                                                Import from a SpringCM{' '}
                                                {displayType.toLowerCase()}
                                            </Text>
                                            <TenantCatalogSearch
                                                kind={displayType.toLowerCase()}
                                                onSelect={(
                                                    reference
                                                ) =>
                                                    importSchema({
                                                        action:
                                                            'tenant',
                                                        uid: reference.value,
                                                        displayType,
                                                    })
                                                }
                                            />
                                        </Box>
                                    )}
                                </Box>
                                <Flex gap={4} align="stretch">
                                    <Box
                                        width="45%"
                                        minH="20rem"
                                        borderWidth="1px"
                                        overflowY="auto"
                                        p={2}
                                    >
                                        <SchemaTree
                                            nodes={draft.nodes}
                                            selectedGuid={
                                                selectedGuid
                                            }
                                            onSelect={(guid) => {
                                                if (validate()) {
                                                    setSelectedGuid(
                                                        guid
                                                    );
                                                }
                                            }}
                                        />
                                    </Box>
                                    <Flex
                                        direction="column"
                                        gap={3}
                                        flex="1"
                                    >
                                        {selected ? (
                                            <>
                                                <Field.Root>
                                                    <Field.Label>
                                                        Name
                                                    </Field.Label>
                                                    <Input
                                                        value={
                                                            selected.name ||
                                                            ''
                                                        }
                                                        onChange={(
                                                            event
                                                        ) =>
                                                            updateSelected(
                                                                (
                                                                    node
                                                                ) => ({
                                                                    ...node,
                                                                    name: event
                                                                        .target
                                                                        .value,
                                                                })
                                                            )
                                                        }
                                                    />
                                                </Field.Root>
                                                {!selected.isRoot && (
                                                    <Field.Root>
                                                        <Field.Label>
                                                            Node Type
                                                        </Field.Label>
                                                        <NativeSelect.Root>
                                                            <NativeSelect.Field
                                                                value={
                                                                    selected.type ||
                                                                    'element'
                                                                }
                                                                onChange={(
                                                                    event
                                                                ) => {
                                                                    const nextType =
                                                                        event
                                                                            .target
                                                                            .value;
                                                                    updateSelected(
                                                                        (node) => {
                                                                            const {
                                                                                nodes,
                                                                                ...remaining
                                                                            } =
                                                                                node;
                                                                            return nextType ===
                                                                                'attribute'
                                                                                ? {
                                                                                      ...remaining,
                                                                                      type: nextType,
                                                                                      dataType:
                                                                                          remaining.dataType ||
                                                                                          'string',
                                                                                  }
                                                                                : {
                                                                                      ...node,
                                                                                      type: nextType,
                                                                                  };
                                                                        }
                                                                    );
                                                                }}
                                                            >
                                                                <option value="element">
                                                                    Element
                                                                </option>
                                                                <option value="attribute">
                                                                    Attribute
                                                                </option>
                                                            </NativeSelect.Field>
                                                            <NativeSelect.Indicator />
                                                        </NativeSelect.Root>
                                                    </Field.Root>
                                                )}
                                                {!selected.nodes && (
                                                    <Field.Root>
                                                        <Field.Label>
                                                            Data Type
                                                        </Field.Label>
                                                        <NativeSelect.Root>
                                                            <NativeSelect.Field
                                                                value={
                                                                    selected.dataType ||
                                                                    'string'
                                                                }
                                                                onChange={(
                                                                    event
                                                                ) =>
                                                                    updateSelected(
                                                                        (
                                                                            node
                                                                        ) => ({
                                                                            ...node,
                                                                            dataType:
                                                                                event
                                                                                    .target
                                                                                    .value,
                                                                        })
                                                                    )
                                                                }
                                                            >
                                                                {dataTypes.map(
                                                                    (
                                                                        type
                                                                    ) => (
                                                                        <option
                                                                            key={
                                                                                type
                                                                            }
                                                                            value={
                                                                                type
                                                                            }
                                                                        >
                                                                            {
                                                                                type
                                                                            }
                                                                        </option>
                                                                    )
                                                                )}
                                                            </NativeSelect.Field>
                                                            <NativeSelect.Indicator />
                                                        </NativeSelect.Root>
                                                    </Field.Root>
                                                )}
                                                <Flex gap={2}>
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={
                                                            selected.type ===
                                                            'attribute'
                                                        }
                                                        onClick={
                                                            addChild
                                                        }
                                                    >
                                                        <FiPlus />
                                                        Add Child
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        disabled={
                                                            selected.isRoot
                                                        }
                                                        onClick={
                                                            deleteSelected
                                                        }
                                                    >
                                                        <FiTrash2 />
                                                        Delete
                                                    </Button>
                                                </Flex>
                                            </>
                                        ) : (
                                            <Text>
                                                Select a schema node.
                                            </Text>
                                        )}
                                        {error && (
                                            <Text
                                                color="red.600"
                                                fontSize="sm"
                                            >
                                                {error}
                                            </Text>
                                        )}
                                    </Flex>
                                </Flex>
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    onClick={() => {
                                        if (!validate()) return;
                                        onSave(
                                            structuredClone(draft)
                                        );
                                        setOpen(false);
                                    }}
                                >
                                    Save
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={() => setOpen(false)}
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
