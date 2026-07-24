import { useEffect, useRef, useState } from 'react';
import {
    Box,
    Button,
    Dialog,
    Flex,
    Input,
    Portal,
    Text,
    Textarea,
} from '@chakra-ui/react';
import {
    FiBold,
    FiExternalLink,
    FiItalic,
    FiLink,
    FiUnderline,
} from 'react-icons/fi';

const blockedElements =
    'script,style,iframe,object,embed,form,input,button,textarea,select,meta,link,base';

const sanitizeRichTextHtml = (html) => {
    const template = document.createElement('template');
    template.innerHTML = html;
    template.content
        .querySelectorAll(blockedElements)
        .forEach((element) => element.remove());
    template.content.querySelectorAll('*').forEach((element) => {
        for (const attribute of [...element.attributes]) {
            if (/^on/i.test(attribute.name)) {
                element.removeAttribute(attribute.name);
            }
        }
        if (element.hasAttribute('href')) {
            const href = element.getAttribute('href').trim();
            if (
                href &&
                !/^(https?:|mailto:|tel:|#|\/)/i.test(href)
            ) {
                element.removeAttribute('href');
            }
        }
    });
    return template.innerHTML;
};

const containsRange = (container, range) =>
    container.contains(range.commonAncestorContainer);

function EditableSurface({ value, onChange, minHeight = '120px' }) {
    const editorRef = useRef(null);
    const linkRangeRef = useRef(null);
    const [linkOpen, setLinkOpen] = useState(false);
    const [linkUrl, setLinkUrl] = useState('');
    const [linkError, setLinkError] = useState('');

    useEffect(() => {
        const editor = editorRef.current;
        if (
            editor &&
            document.activeElement !== editor &&
            editor.innerHTML !== (value || '')
        ) {
            editor.innerHTML = value || '';
        }
    }, [value]);

    const commit = () => {
        const editor = editorRef.current;
        if (!editor) return;
        const sanitized = sanitizeRichTextHtml(editor.innerHTML);
        if (sanitized !== editor.innerHTML) {
            editor.innerHTML = sanitized;
        }
        onChange(sanitized);
    };

    const wrapSelection = (tagName, attributes = {}) => {
        const selection = window.getSelection();
        if (!selection?.rangeCount) return;
        const range = selection.getRangeAt(0);
        if (
            range.collapsed ||
            !editorRef.current ||
            !containsRange(editorRef.current, range)
        ) {
            return;
        }
        const wrapper = document.createElement(tagName);
        Object.entries(attributes).forEach(([name, attributeValue]) =>
            wrapper.setAttribute(name, attributeValue)
        );
        wrapper.append(range.extractContents());
        range.insertNode(wrapper);
        selection.removeAllRanges();
        const nextRange = document.createRange();
        nextRange.selectNodeContents(wrapper);
        selection.addRange(nextRange);
        commit();
    };

    const openLinkDialog = () => {
        const selection = window.getSelection();
        if (!selection?.rangeCount || !editorRef.current) return;
        const range = selection.getRangeAt(0);
        if (
            range.collapsed ||
            !containsRange(editorRef.current, range)
        ) {
            return;
        }
        linkRangeRef.current = range.cloneRange();
        setLinkUrl('');
        setLinkError('');
        setLinkOpen(true);
    };

    const applyLink = () => {
        const href = linkUrl.trim();
        if (!/^(https?:|mailto:|tel:|#|\/)/i.test(href)) {
            setLinkError(
                'Use an HTTP(S), mail, phone, anchor, or relative URL.'
            );
            return;
        }
        const range = linkRangeRef.current;
        if (
            !range ||
            !editorRef.current ||
            !containsRange(editorRef.current, range)
        ) {
            setLinkError('The selected text is no longer available.');
            return;
        }
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        wrapSelection('a', {
            href,
            rel: 'noopener noreferrer',
        });
        linkRangeRef.current = null;
        setLinkOpen(false);
    };

    return (
        <>
            <Box borderWidth="1px" borderColor="gray.200" width="100%">
                <Flex
                    gap={1}
                    p={1}
                    borderBottomWidth="1px"
                    borderColor="gray.200"
                >
                    {[
                        ['Bold', FiBold, 'strong'],
                        ['Italic', FiItalic, 'em'],
                        ['Underline', FiUnderline, 'u'],
                    ].map(([label, Icon, tag]) => (
                        <Button
                            key={label}
                            aria-label={label}
                            size="xs"
                            variant="ghost"
                            onMouseDown={(event) =>
                                event.preventDefault()
                            }
                            onClick={() => wrapSelection(tag)}
                        >
                            <Icon />
                        </Button>
                    ))}
                    <Button
                        aria-label="Add link"
                        size="xs"
                        variant="ghost"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={openLinkDialog}
                    >
                        <FiLink />
                    </Button>
                </Flex>
                <Box
                    ref={editorRef}
                    contentEditable
                    suppressContentEditableWarning
                    aria-label="Rich text content"
                    minHeight={minHeight}
                    p={3}
                    outline="none"
                    overflowY="auto"
                    onInput={commit}
                    onBlur={commit}
                />
            </Box>
            <Dialog.Root
                open={linkOpen}
                onOpenChange={({ open }) => {
                    setLinkOpen(open);
                    if (!open) linkRangeRef.current = null;
                }}
                placement="center"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content>
                            <Dialog.Header>
                                <Dialog.Title>Add Link</Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Input
                                    aria-label="Link URL"
                                    value={linkUrl}
                                    placeholder="https://example.com"
                                    autoFocus
                                    onChange={(event) => {
                                        setLinkUrl(
                                            event.target.value
                                        );
                                        setLinkError('');
                                    }}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter') {
                                            event.preventDefault();
                                            applyLink();
                                        }
                                    }}
                                />
                                {linkError ? (
                                    <Text
                                        color="red.600"
                                        fontSize="sm"
                                        mt={2}
                                    >
                                        {linkError}
                                    </Text>
                                ) : null}
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button onClick={applyLink}>
                                    Add
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={() =>
                                        setLinkOpen(false)
                                    }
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

export default function RichTextControl({
    value,
    onChange,
    placeholder,
}) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(value || '');
    return (
        <Flex direction="column" gap={2} width="100%">
            <Box
                position="relative"
                _before={
                    !value && placeholder
                        ? {
                              content: `"${placeholder}"`,
                              position: 'absolute',
                              left: 3,
                              top: '42px',
                              color: 'gray.400',
                              pointerEvents: 'none',
                          }
                        : undefined
                }
            >
                <EditableSurface value={value} onChange={onChange} />
            </Box>
            <Button
                size="xs"
                variant="ghost"
                alignSelf="flex-end"
                onClick={() => {
                    setDraft(value || '');
                    setOpen(true);
                }}
            >
                <FiExternalLink />
                Pop Out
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
                                    Compose Rich Text
                                </Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <EditableSurface
                                    value={draft}
                                    onChange={setDraft}
                                    minHeight="360px"
                                />
                                <Textarea
                                    aria-label="Rich text HTML source"
                                    value={draft}
                                    onChange={(event) =>
                                        setDraft(event.target.value)
                                    }
                                    mt={3}
                                    fontFamily="mono"
                                    minHeight="120px"
                                />
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    onClick={() => {
                                        onChange(draft);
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
        </Flex>
    );
}

export { sanitizeRichTextHtml };
