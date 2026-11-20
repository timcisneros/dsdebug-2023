import { serviceFailure } from '../../../src/utils/serviceErrors.js';
import { analyzeExpressions } from '../../../src/server/traceExpressions.js';

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } };

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Use POST.' });
    }
    // Same-origin browser use only; do not turn a local analysis endpoint into
    // a cross-site source upload or unauthenticated remote compiler proxy.
    try {
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
            return res.status(403).json({ error: 'Origin does not match this application.' });
        }
    } catch { return res.status(403).json({ error: 'Invalid origin.' }); }
    try {
        return res.status(200).json({ results: await analyzeExpressions(req.body?.expressions) });
    } catch (error) {
        const code = ['TRACE_INVALID', 'TRACE_LIMIT', 'TRACE_BUSY'].includes(error?.code) ? error.code : 'TRACE_UNAVAILABLE';
        return res.status(['TRACE_INVALID', 'TRACE_LIMIT'].includes(code) ? 400 : 503).json(serviceFailure(code));
    }
}
