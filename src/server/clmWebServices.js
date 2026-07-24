const allowedActions = new Set(['list', 'methods', 'consume']);

const isSafeUrl = (url) =>
    url.protocol === 'https:' ||
    (url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '::1'].includes(url.hostname));

const validateWsdl = (wsdl) => {
    if (!wsdl || typeof wsdl !== 'object' || Array.isArray(wsdl)) {
        throw new Error('A WSDL object is required.');
    }
    const allowedKeys = new Set(['Id', 'Name', 'Url']);
    const result = {};
    for (const [key, value] of Object.entries(wsdl)) {
        if (
            allowedKeys.has(key) &&
            ['string', 'number'].includes(typeof value)
        ) {
            result[key] = value;
        }
    }
    if (!Object.hasOwn(result, 'Id') && !Object.hasOwn(result, 'Url')) {
        throw new Error('The WSDL must contain an Id or Url.');
    }
    return result;
};

export const normalizeClmWebServiceResult = (action, payload) => {
    if (!payload || typeof payload !== 'object') {
        throw new Error('The CLM web-service response is invalid.');
    }
    if (payload.success === false) {
        throw new Error(
            typeof payload.error === 'string'
                ? payload.error
                : 'The CLM web-service request failed.'
        );
    }
    if (action === 'list') {
        if (!Array.isArray(payload.wsdls)) {
            throw new Error('The CLM response did not contain a WSDL list.');
        }
        return { wsdls: payload.wsdls.map(validateWsdl) };
    }
    if (
        !payload.wsdl ||
        !Array.isArray(payload.methods)
    ) {
        throw new Error(
            'The CLM response did not contain WSDL methods.'
        );
    }
    return {
        wsdl: validateWsdl(payload.wsdl),
        methods: payload.methods.map((method) => {
            if (
                !method ||
                typeof method.Name !== 'string' ||
                !Array.isArray(method.Parameters)
            ) {
                throw new Error(
                    'The CLM response contained an invalid WSDL method.'
                );
            }
            return {
                Name: method.Name,
                Parameters: method.Parameters.map((parameter) => ({
                    Name: String(parameter?.Name ?? ''),
                    Type: String(parameter?.Type ?? ''),
                })),
            };
        }),
    };
};

export const requestClmWebServices = async ({
    action,
    wsdl,
    environment = process.env,
    fetchImplementation = fetch,
}) => {
    if (!allowedActions.has(action)) {
        throw new Error(`Unsupported CLM web-service action: ${action}`);
    }
    const bridgeUrl = environment.DSDEBUG_CLM_WEB_SERVICES_URL;
    const designerUrl = environment.DSDEBUG_CLM_DESIGNER_URL;
    if (!bridgeUrl && !designerUrl) {
        return { configured: false };
    }

    const direct = !bridgeUrl;
    const base = new URL(bridgeUrl || designerUrl);
    if (!isSafeUrl(base)) {
        throw new Error(
            'The CLM web-service URL must use HTTPS (HTTP is allowed only for localhost).'
        );
    }
    const actionPath = {
        list: 'loadWsdls',
        methods: 'getWsdlMethods',
        consume: 'consumeWsdl',
    }[action];
    const url = direct
        ? new URL(
              `${base.toString().replace(/\/$/, '')}/${actionPath}`
          )
        : base;
    if (!direct) url.searchParams.set('action', action);
    const validatedWsdl = action === 'list' ? null : validateWsdl(wsdl);
    if (direct && action === 'methods') {
        Object.entries(validatedWsdl).forEach(([key, value]) =>
            url.searchParams.set(key, String(value))
        );
    }

    const headers = { Accept: 'application/json' };
    const token =
        environment.DSDEBUG_CLM_WEB_SERVICES_TOKEN;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (direct && environment.DSDEBUG_CLM_DESIGNER_COOKIE) {
        headers.Cookie = environment.DSDEBUG_CLM_DESIGNER_COOKIE;
    }
    if (direct && environment.DSDEBUG_CLM_DESIGNER_CSRF_TOKEN) {
        headers['X-CSRF-Token'] =
            environment.DSDEBUG_CLM_DESIGNER_CSRF_TOKEN;
    }
    const usesBody =
        (!direct && action !== 'list') ||
        (direct && action === 'consume');
    if (usesBody) headers['Content-Type'] = 'application/json';
    const response = await fetchImplementation(url, {
        method: usesBody ? 'POST' : 'GET',
        headers,
        ...(usesBody
            ? {
                  body: JSON.stringify(
                      direct
                          ? validatedWsdl
                          : { wsdl: validatedWsdl }
                  ),
              }
            : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
        throw new Error(
            `CLM web-service request failed with status ${response.status}.`
        );
    }
    return {
        configured: true,
        ...normalizeClmWebServiceResult(
            action,
            await response.json()
        ),
    };
};

export { allowedActions, validateWsdl };
