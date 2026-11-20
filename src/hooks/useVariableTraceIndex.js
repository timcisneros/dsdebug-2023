import { serviceErrorMessage } from '../utils/serviceErrors.js';
import { useEffect, useMemo, useState } from 'react';
import { buildVariableTraceIndex } from '../utils/variableTrace.js';
import { getCachedExpressionAnalyses, loadExpressionAnalysis } from '../utils/loadExpressionAnalysis.js';
import { getCachedTraceNames, loadTraceNames } from '../utils/loadTraceNames.js';

export default function useVariableTraceIndex(data) {
    const [result, setResult] = useState(null);
    const [nameResult, setNameResult] = useState(null);
    const [revision, setRevision] = useState(0);
    const initial = useMemo(() => buildVariableTraceIndex(data, getCachedExpressionAnalyses(), getCachedTraceNames()), [data]);
    const key = JSON.stringify(initial.expressions);
    useEffect(() => {
        const requests = JSON.parse(key);
        if (!requests.length) return;
        let current = true;
        loadExpressionAnalysis(requests).then(
            (analyses) => { if (current) setResult({ key, analyses }); },
            (error) => { if (current) setResult({ key, error: serviceErrorMessage(error, 'TRACE_UNAVAILABLE') }); },
        );
        return () => { current = false; };
    }, [key, revision]); // exact source pairs; changing graph layout needn't recompile
    const expressionIndex = useMemo(() => result?.key === key && result.analyses
        ? buildVariableTraceIndex(data, result.analyses, getCachedTraceNames()) : initial, [data, initial, result, key]);
    const nameKey = JSON.stringify(expressionIndex.nameRequests);
    useEffect(() => {
        const names = JSON.parse(nameKey);
        if (!names.length) return;
        let current = true;
        loadTraceNames(names).then(
            keys => { if (current) setNameResult({ key: nameKey, keys }); },
            error => { if (current) setNameResult({ key: nameKey, error: serviceErrorMessage(error, 'TRACE_NAMES_UNAVAILABLE') }); },
        );
        return () => { current = false; };
    }, [nameKey, revision]);
    const index = useMemo(() => nameResult?.key === nameKey && nameResult.keys
        ? buildVariableTraceIndex(data, result?.key === key && result.analyses || getCachedExpressionAnalyses(), nameResult.keys)
        : expressionIndex, [data, expressionIndex, result, key, nameResult, nameKey]);
    const expressionError = result?.key === key && result.error;
    const nameError = nameResult?.key === nameKey && nameResult.error;
    return { ...index, analyzing: index.diagnostics.some(d =>
        (d.code === 'expression-not-analyzed' && !expressionError) || (d.code === 'name-matching-pending' && !nameError)),
        analysisError: [expressionError, nameError].filter(Boolean).join(' ') || null,
        retryAnalysis: () => { setResult(null); setNameResult(null); setRevision(r => r + 1); } };
}
