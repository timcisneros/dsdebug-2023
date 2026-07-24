const isSafeExpressionUrl = (url) =>
    url.protocol === 'https:' ||
    (url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '::1'].includes(url.hostname));

export const normalizeExpressionCompileResult = (payload) => {
    if (!payload || typeof payload !== 'object') {
        throw new Error('The expression compiler returned an invalid response.');
    }
    if (payload.success === true) {
        return { success: true, output: '' };
    }
    if (payload.success === false) {
        return {
            success: false,
            output:
                typeof payload.error === 'string'
                    ? payload.error
                    : 'The expression did not compile.',
        };
    }
    throw new Error(
        "The expression compiler response must contain a boolean 'success' value."
    );
};

export const compileClmExpression = async ({
    expression,
    environment = process.env,
    fetchImplementation = fetch,
}) => {
    const configuredUrl =
        environment.DSDEBUG_CLM_EXPRESSION_URL ||
        'http://127.0.0.1:5055/expression';

    const url = new URL(configuredUrl);
    if (!isSafeExpressionUrl(url)) {
        throw new Error(
            'DSDEBUG_CLM_EXPRESSION_URL must use HTTPS (HTTP is allowed only for localhost).'
        );
    }

    const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
    };
    if (environment.DSDEBUG_CLM_EXPRESSION_TOKEN) {
        headers.Authorization =
            `Bearer ${environment.DSDEBUG_CLM_EXPRESSION_TOKEN}`;
    }
    if (environment.DSDEBUG_CLM_EXPRESSION_COOKIE) {
        headers.Cookie = environment.DSDEBUG_CLM_EXPRESSION_COOKIE;
    }
    if (environment.DSDEBUG_CLM_EXPRESSION_CSRF_TOKEN) {
        headers['X-CSRF-Token'] =
            environment.DSDEBUG_CLM_EXPRESSION_CSRF_TOKEN;
    }

    const response = await fetchImplementation(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(expression),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
        throw new Error(
            `CLM expression compiler request failed with status ${response.status}.`
        );
    }

    return {
        configured: true,
        ...normalizeExpressionCompileResult(await response.json()),
    };
};
