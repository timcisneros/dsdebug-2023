import { useState } from 'react';
import {
    Button,
    Flex,
    Input,
    NativeSelect,
    Text,
} from '@chakra-ui/react';

export default function TenantCatalogSearch({
    kind,
    onSelect,
    allowedReferenceTypes,
}) {
    const [query, setQuery] = useState('');
    const [items, setItems] = useState([]);
    const [configured, setConfigured] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const search = async () => {
        setLoading(true);
        setError('');
        try {
            const response = await fetch(
                `/api/clm/catalog?kind=${encodeURIComponent(kind)}&query=${encodeURIComponent(query)}`
            );
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(
                    payload.error || 'Unable to search the CLM catalog.'
                );
            }
            setConfigured(payload.configured === true);
            const nextItems = Array.isArray(payload.items)
                ? payload.items
                : [];
            setItems(
                Array.isArray(allowedReferenceTypes)
                    ? nextItems.filter((item) =>
                          allowedReferenceTypes.includes(
                              item.reference?.type
                          )
                      )
                    : nextItems
            );
        } catch (searchError) {
            setError(
                searchError instanceof Error
                    ? searchError.message
                    : 'Unable to search the CLM catalog.'
            );
        } finally {
            setLoading(false);
        }
    };

    return (
        <Flex direction="column" gap={2} width="100%">
            <Flex gap={2}>
                <Input
                    aria-label={`Search ${kind} catalog`}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            search();
                        }
                    }}
                />
                <Button loading={loading} onClick={search}>
                    Search Tenant
                </Button>
            </Flex>
            {configured === false && (
                <Text fontSize="sm" color="gray.600">
                    Live CLM catalog access is not configured.
                </Text>
            )}
            {error && (
                <Text fontSize="sm" color="red.600">
                    {error}
                </Text>
            )}
            {items.length > 0 && (
                <NativeSelect.Root width="100%">
                    <NativeSelect.Field
                        aria-label={`${kind} catalog result`}
                        value=""
                        onChange={(event) => {
                            const item =
                                items[Number(event.target.value)];
                            if (item) {
                                onSelect(
                                    structuredClone(item.reference)
                                );
                            }
                        }}
                    >
                        <option value="">Select a tenant item</option>
                        {items.map((item, index) => (
                            <option
                                key={`${item.label}-${index}`}
                                value={index}
                            >
                                {item.label}
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            )}
        </Flex>
    );
}
