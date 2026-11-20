import { serviceFailure } from '../../../src/utils/serviceErrors.js';
import { importClmVariableSchema } from '../../../src/server/clmBrowserSchema.js';

export default async function handler(request, response) {
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return response
            .status(405)
            .json({ error: 'Method not allowed.' });
    }
    const { action, xml, uid, displayType } = request.body || {};
    if (typeof xml === 'string' && xml.length > 2_000_000) {
        return response.status(400).json(serviceFailure('SCHEMA_LIMIT'));
    }
    const debugUrl =
        process.env.DSDEBUG_CLM_CATALOG_BROWSER_URL;
    if (!debugUrl) {
        return response.status(200).json({
            configured: false,
        });
    }
    try {
        const result = await importClmVariableSchema({
            action,
            xml,
            uid,
            displayType,
            debugUrl,
        });
        return response.status(200).json({
            configured: true,
            ...result,
        });
    } catch {
        return response.status(502).json(serviceFailure('SCHEMA_UNAVAILABLE'));
    }
}
