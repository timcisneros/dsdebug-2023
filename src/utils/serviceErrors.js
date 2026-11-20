// Service failures describe the affected product capability. Raw transport,
// process, build, configuration, and response-parser errors stay out of the UI.
const messages = {
    TRACE_NAMES_UNAVAILABLE: 'Variable name matching is unavailable. Try again.',
    TRACE_NAMES_INVALID: 'Variable name matching could not process this input.',
    TRACE_NAMES_LIMIT: 'The variable names exceed the analysis size limit.',
    TRACE_UNAVAILABLE: 'Expression analysis is unavailable. Try again.',
    TRACE_BUSY: 'Expression analysis is busy. Try again shortly.',
    TRACE_INVALID: 'Expression analysis could not process this input.',
    TRACE_LIMIT: 'The expressions exceed the analysis size limit.',
    EXPRESSION_LIMIT: 'Expression code is limited to 100,000 characters.',
    EXPRESSION_INVALID: 'The expression contains invalid fields.',
    SCHEMA_LIMIT: 'XML input is limited to 2,000,000 characters.',
    CATALOG_QUERY_LIMIT: 'Catalog searches are limited to 200 characters.',
    EXPRESSION_UNAVAILABLE: 'Expression validation is unavailable. Try again.',
    CATALOG_UNAVAILABLE: 'The CLM catalog is unavailable. Try again.',
    SCHEMA_UNAVAILABLE: 'Schema import is unavailable. Try again.',
    WEB_SERVICES_UNAVAILABLE: 'CLM web services are unavailable. Try again.',
};

export const serviceErrorMessage = (error, fallback) => messages[
    Object.hasOwn(messages, error?.code) ? error.code : fallback
];

export const serviceError = (code) => Object.assign(new Error(serviceErrorMessage(null, code)), { code });

export const serviceFailure = (code) => ({ code, error: serviceErrorMessage(null, code) });

export const readServiceResponse = async (response, fallback) => {
    try {
        const payload = await response.json();
        if (!response.ok) throw serviceError(Object.hasOwn(messages, payload?.code) ? payload.code : fallback);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw serviceError(fallback);
        return payload;
    } catch (error) {
        throw serviceError(Object.hasOwn(messages, error?.code) ? error.code : fallback);
    }
};
