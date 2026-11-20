import { readServiceResponse, serviceError, serviceErrorMessage } from './serviceErrors.js';
import { expressionKey } from './expressionReferences.js';

const cache = new Map();
const pending = new Map();
export const getCachedExpressionAnalyses = () => new Map(cache);
const save = (key, value) => {
    cache.delete(key);
    cache.set(key, value);
    if (cache.size > 512) cache.delete(cache.keys().next().value);
};
export const loadExpressionAnalysis = async (requests) => {
    const unique = new Map(requests.map((request) => [expressionKey(request), request]));
    const missing = [...unique].filter(([key]) => !cache.has(key) && !pending.has(key));
    // Bound each local compiler batch; independently cache exact source pairs.
    while (missing.length) {
        const batch = [];
        let size = 0;
        while (missing.length && batch.length < 64) {
            const length = missing[0][1].code.length + missing[0][1].additionalCode.length;
            if (batch.length && size + length > 500_000) break;
            batch.push(missing.shift()); size += length;
        }
        const promise = (async () => {
            const response = await fetch('/api/trace/expressions', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ expressions: batch.map(([, request]) => request) }),
                signal: AbortSignal.timeout(60_000),
            });
            const payload = await readServiceResponse(response, 'TRACE_UNAVAILABLE');
            if (!Array.isArray(payload.results) || payload.results.length !== batch.length) throw serviceError('TRACE_UNAVAILABLE');
            return payload.results;
        })();
        batch.forEach(([key], index) => {
            const item = promise.then((results) => { save(key, results[index]); return results[index]; }).finally(() => pending.delete(key));
            // A later batch may fail before a caller awaits this one.
            item.catch(() => {});
            pending.set(key, item);
        });
    }
    try {
        return new Map(await Promise.all([...unique.keys()].map(async (key) => [key, cache.get(key) ?? await pending.get(key)])));
    } catch (error) {
        throw Object.assign(new Error(serviceErrorMessage(error, 'TRACE_UNAVAILABLE')), { code: error?.code });
    }
};
