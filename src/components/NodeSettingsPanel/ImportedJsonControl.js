import { Box, Text, Textarea } from '@chakra-ui/react';
import { useState } from 'react';

const serialize = (value) => JSON.stringify(value, null, 2);

export default function ImportedJsonControl({ value, onChange }) {
    const [error, setError] = useState('');
    const serializedValue = serialize(value);

    return (
        <Box width="100%">
            <Textarea
                key={serializedValue}
                aria-label="Imported field JSON"
                fontFamily="mono"
                minHeight="8rem"
                defaultValue={serializedValue}
                onChange={(event) => {
                    const nextDraft = event.target.value;
                    try {
                        JSON.parse(nextDraft);
                        setError('');
                    } catch {
                        setError(
                            'Enter valid JSON. The imported value has not been changed.'
                        );
                    }
                }}
                onBlur={(event) => {
                    try {
                        const nextValue = JSON.parse(
                            event.currentTarget.value
                        );
                        setError('');
                        if (serialize(nextValue) !== serialize(value)) {
                            onChange(nextValue);
                        }
                    } catch {
                        setError(
                            'Enter valid JSON. The imported value has not been changed.'
                        );
                    }
                }}
            />
            {error && (
                <Text color="red.500" fontSize="sm" mt={1}>
                    {error}
                </Text>
            )}
            <Text color="gray.500" fontSize="xs" mt={1}>
                Imported wrapper type and surrounding properties are preserved.
            </Text>
        </Box>
    );
}
