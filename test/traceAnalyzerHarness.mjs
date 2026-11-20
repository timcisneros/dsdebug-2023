import { execFileSync } from 'node:child_process';
import { analyzerPath } from '../src/server/traceExpressions.js';
import { expressionKey, expressionRequest } from '../src/utils/expressionReferences.js';
import { buildVariableTraceIndex as buildIndex } from '../src/utils/variableTrace.js';

const cache = new Map();
const nameCache = new Map();
const analyze = (requests) => {
    const missing = requests.filter((request) => !cache.has(expressionKey(request)));
    if (missing.length) {
        const results = JSON.parse(execFileSync('dotnet', [analyzerPath, '--trace'], {
            input: JSON.stringify(missing), encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
        }));
        missing.forEach((request, i) => cache.set(expressionKey(request), results[i]));
    }
    return cache;
};
export const buildVariableTraceIndex = (data) => {
    const analyses = analyze(buildIndex(data).expressions);
    const initial = buildIndex(data, analyses);
    const missing = initial.nameRequests.filter(name => !nameCache.has(name));
    if (missing.length) {
        const keys = JSON.parse(execFileSync('dotnet', [analyzerPath, '--name-keys'], {
            input: JSON.stringify(missing), encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
        }));
        missing.forEach((name, i) => nameCache.set(name, keys[i]));
    }
    return buildIndex(data, analyses, nameCache);
};
export const findExpressionReferences = (code, additionalCode = '') => {
    const request = expressionRequest({ code, additionalCode });
    return analyze([request]).get(expressionKey(request));
};
