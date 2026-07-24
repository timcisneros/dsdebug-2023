import {
    fetchClmCatalog,
    supportedKinds,
} from '../../../src/server/clmCatalog';

export default async function handler(request, response) {
    if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        return response.status(405).json({ error: 'Method not allowed.' });
    }

    const kind = Array.isArray(request.query.kind)
        ? request.query.kind[0]
        : request.query.kind;
    const query = Array.isArray(request.query.query)
        ? request.query.query[0]
        : request.query.query || '';
    response.setHeader('Cache-Control', 'no-store');
    if (!supportedKinds.has(kind)) {
        return response.status(400).json({
            error: 'Unsupported CLM catalog kind.',
        });
    }
    if (query.length > 200) {
        return response.status(400).json({
            error: 'Catalog queries are limited to 200 characters.',
        });
    }

    try {
        const result = await fetchClmCatalog({ kind, query });
        return response.status(200).json(result);
    } catch (error) {
        return response.status(502).json({
            error:
                error instanceof Error
                    ? error.message
                    : 'Unable to load the CLM catalog.',
        });
    }
}
