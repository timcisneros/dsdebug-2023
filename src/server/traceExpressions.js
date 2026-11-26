import { serviceError } from '../utils/serviceErrors.js';
import { execFile } from 'node:child_process';
import path from 'node:path';

export const analyzerPath = path.join(process.cwd(), 'services/clm-expression-compiler/bin/Debug/net10.0/ClmExpressionCompiler.dll');
const publishedDirectory = path.join(process.cwd(), 'build/vercel-expression-analyzer');
const publishedAnalyzer = path.join(publishedDirectory, 'ClmExpressionCompiler');
const runAnalyzer = (mode, callback) => {
    const standalone = process.env.DSDEBUG_VERCEL_BUILD === '1';
    return execFile(
        standalone ? publishedAnalyzer : 'dotnet',
        standalone ? [mode] : [analyzerPath, mode],
        {
            timeout: 30_000,
            maxBuffer: 8 * 1024 * 1024,
            env: standalone ? {
                ...process.env,
                LD_LIBRARY_PATH: [publishedDirectory, process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter),
            } : process.env,
        },
        callback
    );
};
let active = 0;
const queue = [];

// Local compiler only. No expression code is executed or sent to CLM, and no
// source or subprocess stderr (which could contain source) is logged/returned.
export const analyzeExpressions = async (requests) => {
    if (!Array.isArray(requests) || requests.some((r) =>
        !r || typeof r.code !== 'string' || typeof r.additionalCode !== 'string')) {
        throw serviceError('TRACE_INVALID');
    }
    if (requests.length > 128 || requests.some((r) => r.code.length + r.additionalCode.length > 100_000) ||
        requests.reduce((sum, r) => sum + r.code.length + r.additionalCode.length, 0) > 1_000_000) {
        throw serviceError('TRACE_LIMIT');
    }
    if (!requests.length) return [];
    if (active >= 2) {
        if (queue.length >= 8) throw serviceError('TRACE_BUSY');
        await new Promise((resolve) => queue.push(resolve));
    } else active++;
    try {
        return await new Promise((resolve, reject) => {
            const child = runAnalyzer('--trace', (error, stdout) => {
                if (error) return reject(serviceError('TRACE_UNAVAILABLE'));
                try {
                    const results = JSON.parse(stdout);
                    if (!Array.isArray(results) || results.length !== requests.length || results.some((r) =>
                        !Array.isArray(r.references) || !Array.isArray(r.diagnostics))) throw new Error();
                    resolve(results);
                } catch { reject(serviceError('TRACE_UNAVAILABLE')); }
            });
            child.stdin.on('error', () => {});
            child.stdin.end(JSON.stringify(requests));
        });
    } finally {
        if (queue.length) queue.shift()();
        else active--;
    }
};

export const analyzeTraceNames = async (names) => {
    if (!Array.isArray(names) || names.some(name => typeof name !== 'string')) throw serviceError('TRACE_NAMES_INVALID');
    if (names.length > 4096 || names.some(name => name.length > 100_000) ||
        names.reduce((sum, name) => sum + name.length, 0) > 1_000_000) throw serviceError('TRACE_NAMES_LIMIT');
    if (!names.length) return [];
    if (active >= 2) {
        if (queue.length >= 8) throw serviceError('TRACE_NAMES_UNAVAILABLE');
        await new Promise(resolve => queue.push(resolve));
    } else active++;
    try {
        return await new Promise((resolve, reject) => {
            const child = runAnalyzer('--name-keys', (error, stdout) => {
                if (error) return reject(serviceError('TRACE_NAMES_UNAVAILABLE'));
                try {
                    const results = JSON.parse(stdout);
                    if (!Array.isArray(results) || results.length !== names.length ||
                        results.some(key => typeof key !== 'string')) throw new Error();
                    resolve(results);
                } catch { reject(serviceError('TRACE_NAMES_UNAVAILABLE')); }
            });
            child.stdin.on('error', () => {});
            child.stdin.end(JSON.stringify(names));
        });
    } finally {
        if (queue.length) queue.shift()();
        else active--;
    }
};
