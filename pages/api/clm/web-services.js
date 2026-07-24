import {
    allowedActions,
    requestClmWebServices,
} from '../../../src/server/clmWebServices';

export default async function handler(request, response) {
    if (!['GET', 'POST'].includes(request.method)) {
        response.setHeader('Allow', 'GET, POST');
        return response.status(405).json({ error: 'Method not allowed.' });
    }
    const action =
        request.method === 'GET'
            ? 'list'
            : request.body?.action;
    if (!allowedActions.has(action)) {
        return response.status(400).json({
            error: 'Unsupported CLM web-service action.',
        });
    }
    if (
        (action === 'list' && request.method !== 'GET') ||
        (action !== 'list' && request.method !== 'POST')
    ) {
        return response.status(405).json({
            error: 'This action does not support the requested method.',
        });
    }
    response.setHeader('Cache-Control', 'no-store');
    try {
        const result = await requestClmWebServices({
            action,
            wsdl: request.body?.wsdl,
        });
        return response.status(200).json(result);
    } catch (error) {
        return response.status(502).json({
            error:
                error instanceof Error
                    ? error.message
                    : 'Unable to load CLM web services.',
        });
    }
}
