import { compileClmExpression } from '../../../src/server/clmExpression';
import { validateExpressionPayload } from '../../../src/utils/expressionValue';

export default async function handler(request, response) {
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return response.status(405).json({ error: 'Method not allowed.' });
    }

    const validationError = validateExpressionPayload(request.body);
    if (validationError) {
        return response.status(400).json({ error: validationError });
    }
    if (request.body.code.length > 100000) {
        return response.status(400).json({
            error: 'Expression code is limited to 100,000 characters.',
        });
    }

    try {
        const result = await compileClmExpression({
            expression: request.body,
        });
        return response.status(200).json(result);
    } catch (error) {
        return response.status(502).json({
            error:
                error instanceof Error
                    ? error.message
                    : 'Unable to compile the expression.',
        });
    }
}

