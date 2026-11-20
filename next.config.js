/** @type {import('next').NextConfig} */
const nextConfig = {
    reactStrictMode: false,
    outputFileTracingIncludes: {
        '/api/trace/expressions': ['./services/clm-expression-compiler/bin/Debug/net10.0/**/*'],
    },
};

module.exports = nextConfig;
