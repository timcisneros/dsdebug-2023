import { readServiceResponse, serviceError, serviceErrorMessage } from './serviceErrors.js';

const cache = new Map();
const pending = new Map();
export const getCachedTraceNames = () => new Map(cache);

// CLM's observed runtime name comparison is linguistic and case insensitive.
// Use the native comparer; browser collators also equate width/kana forms that
// the live CLM runtime distinguishes. These keys never normalize XML children.
export const loadTraceNames = async (names) => {
    const unique = [...new Set(names)];
    const missing = unique.filter(name => !cache.has(name) && !pending.has(name));
    while (missing.length) {
        const batch = [];
        let size = 0;
        while (missing.length && batch.length < 1024 && (!batch.length || size + missing[0].length <= 500_000)) {
            const name = missing.shift();
            batch.push(name); size += name.length;
        }
        const promise = (async () => {
            const response = await fetch('/api/trace/names', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ names: batch }), signal: AbortSignal.timeout(60_000),
            });
            const payload = await readServiceResponse(response, 'TRACE_NAMES_UNAVAILABLE');
            if (!Array.isArray(payload.results) || payload.results.length !== batch.length ||
                payload.results.some(key => typeof key !== 'string')) throw serviceError('TRACE_NAMES_UNAVAILABLE');
            return payload.results;
        })();
        batch.forEach((name, i) => {
            const item = promise.then(results => {
                cache.delete(name); cache.set(name, results[i]);
                if (cache.size > 8192) cache.delete(cache.keys().next().value);
                return results[i];
            }).finally(() => pending.delete(name));
            item.catch(() => {});
            pending.set(name, item);
        });
    }
    try {
        return new Map(await Promise.all(unique.map(async name => [name, cache.get(name) ?? await pending.get(name)])));
    } catch (error) {
        throw Object.assign(new Error(serviceErrorMessage(error, 'TRACE_NAMES_UNAVAILABLE')), { code: error?.code });
    }
};
