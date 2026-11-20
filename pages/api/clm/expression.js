import { serviceFailure } from '../../../src/utils/serviceErrors.js';
import { compileClmExpression } from '../../../src/server/clmExpression.js';
import { validateExpressionPayload } from '../../../src/utils/expressionValue.js';

export default async function handler(request, response) {
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return response.status(405).json({ error: 'Method not allowed.' });
    }

    const validationError = validateExpressionPayload(request.body);
    if (validationError) {
        return response.status(400).json(serviceFailure('EXPRESSION_INVALID'));
    }
    if (request.body.code.length > 100000) {
        return response.status(400).json(serviceFailure('EXPRESSION_LIMIT'));
    }

    try {
        const result = await compileClmExpression({
            expression: request.body,
        });
        return response.status(200).json(result);
    } catch {
        return response.status(502).json(serviceFailure('EXPRESSION_UNAVAILABLE'));
    }
}
