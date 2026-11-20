import entities from './clmHtmlEntities.json' with { type: 'json' };

// One HTML4 decode pass, matching the observed CLM text expansion. HTML5-only
// entities, missing semicolons and differently cased names stay literal.
// Keep a sparse source map so navigation points to the stored, encoded text.
export const decodeClmText = (source) => {
    const changes = [];
    let delta = 0;
    const text = source.replace(/&([^;&]*);/g, (entity, body, offset) => {
        let value;
        if (body.startsWith('#')) {
            const numeric = body.slice(1);
            const hex = /^[xX][0-9a-fA-F]+$/.test(numeric);
            const decimal = /^[\t\n\v\f\r ]*[+-]?[0-9]+[\t\n\v\f\r ]*$/.test(numeric);
            const code = hex ? Number.parseInt(numeric.slice(1), 16) : decimal ? Number(numeric) : NaN;
            if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff))
                value = String.fromCodePoint(code);
        } else if (Object.hasOwn(entities, body)) value = entities[body];
        if (value === undefined) return entity;
        changes.push({ start: offset - delta, end: offset - delta + value.length, sourceStart: offset, sourceEnd: offset + entity.length });
        delta += entity.length - value.length;
        return value;
    });
    const sourceOffset = (offset) => {
        let low = 0, high = changes.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (changes[middle].start <= offset) low = middle + 1;
            else high = middle;
        }
        const change = changes[low - 1];
        return !change ? offset : offset < change.end ? change.sourceStart : change.sourceEnd + offset - change.end;
    };
    return { text, sourceOffset };
};
