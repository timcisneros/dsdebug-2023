import { Checkbox } from '@chakra-ui/react';
import {
    readBooleanFieldValue,
    serializeBooleanFieldValue,
} from '../../../utils/booleanFieldValue';

const CustomCheckbox = ({
    editedNode,
    handleInputChange,
    getNestedValue,
    field,
    getDisplayName,
    currentActivityName,
    wrapperType,
}) => {
    const boolValues = field.config?.boolValues;
    const isChecked = readBooleanFieldValue(
        getNestedValue(editedNode, field.path),
        boolValues
    );

    const handleChange = ({ checked }) => {
        const newValue = serializeBooleanFieldValue(
            checked === true,
            {
                boolValues,
                wrapperType,
            }
        );
        handleInputChange(
            field.path,
            newValue,
            field.config.schemaType
        );
    };

    return (
        <Checkbox.Root checked={isChecked} onCheckedChange={handleChange}>
            <Checkbox.HiddenInput />
            <Checkbox.Control />
            <Checkbox.Label>
                {getDisplayName(field.path, currentActivityName)}
            </Checkbox.Label>
        </Checkbox.Root>
    );
};

export default CustomCheckbox;
