// Keys include helper code: C# symbol binding can change when helpers change.
export const expressionRequest = (value) => ({
    code: typeof value === 'string' ? value : typeof value?.code === 'string' ? value.code : '',
    additionalCode: typeof value?.additionalCode === 'string' ? value.additionalCode : '',
});
export const expressionKey = (value) => JSON.stringify(expressionRequest(value));

export const findExpressionReferences = (value, analyses) => analyses?.get(expressionKey(value)) ?? {
    references: [],
    diagnostics: [{ code: 'expression-not-analyzed', message: 'Expression analysis is unavailable.', part: 'code' }],
};
