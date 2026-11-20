import { serviceFailure } from '../../../src/utils/serviceErrors.js';
import { analyzeTraceNames } from '../../../src/server/traceExpressions.js';

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } };

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Use POST.' });
    }
    try {
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
            return res.status(403).json({ error: 'Origin does not match this application.' });
    } catch { return res.status(403).json({ error: 'Invalid origin.' }); }
    try {
        return res.status(200).json({ results: await analyzeTraceNames(req.body?.names) });
    } catch (error) {
        const invalid = ['TRACE_NAMES_INVALID', 'TRACE_NAMES_LIMIT'].includes(error?.code);
        return res.status(invalid ? 400 : 503).json(serviceFailure(invalid ? error.code : 'TRACE_NAMES_UNAVAILABLE'));
    }
}
