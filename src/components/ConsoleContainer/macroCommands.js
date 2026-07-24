import { parseCommandLine } from './commandParser.js';

const macroNamePattern = /^[a-z][a-z0-9_-]*$/;

export const createMacroDefinition = ({
    aliases,
    commandNames,
    name,
    source,
}) => {
    const normalizedName = name.toLowerCase();

    if (!macroNamePattern.test(normalizedName)) {
        return {
            ok: false,
            error: 'Macro names must start with a letter and contain only letters, numbers, underscores, or hyphens.',
        };
    }
    if (commandNames.has(normalizedName)) {
        return {
            ok: false,
            error: `Macro '${normalizedName}' conflicts with a built-in command.`,
        };
    }
    if (
        Object.keys(aliases).some(
            (alias) => alias.toLowerCase() === normalizedName
        )
    ) {
        return {
            ok: false,
            error: `Macro '${normalizedName}' conflicts with an item alias.`,
        };
    }

    let parsedCommands;
    try {
        parsedCommands = parseCommandLine(source);
    } catch (error) {
        return {
            ok: false,
            error: `Could not parse macro command: ${error.message}`,
        };
    }
    if (parsedCommands.length === 0) {
        return { ok: false, error: 'A macro command cannot be empty.' };
    }

    for (const group of parsedCommands) {
        for (const command of group.pipeline) {
            if (command.name === 'macro') {
                return {
                    ok: false,
                    error: 'Macros cannot contain macro management commands.',
                };
            }
            if (!commandNames.has(command.name)) {
                return {
                    ok: false,
                    error: `Macro contains unknown command: ${command.name}`,
                };
            }
        }
    }

    return {
        ok: true,
        value: {
            name: normalizedName,
            command: source,
            parsedCommands,
        },
    };
};

export const getMacroRecords = (macros) =>
    Object.values(macros)
        .map(({ name, command }) => ({ name, command }))
        .sort((left, right) => left.name.localeCompare(right.name));
