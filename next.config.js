const usePublishedAnalyzer = process.env.DSDEBUG_VERCEL_BUILD === '1';
const traceAnalyzerFiles = usePublishedAnalyzer
    ? ['./build/vercel-expression-analyzer/**/*']
    : ['./services/clm-expression-compiler/bin/Debug/net10.0/**/*'];

/** @type {import('next').NextConfig} */
const nextConfig = {
    reactStrictMode: false,
    env: {
        DSDEBUG_VERCEL_BUILD: usePublishedAnalyzer ? '1' : '0',
    },
    outputFileTracingIncludes: {
        '/api/trace/expressions': traceAnalyzerFiles,
        '/api/trace/names': traceAnalyzerFiles,
    },
};

module.exports = nextConfig;
