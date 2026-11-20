import { spawnSync } from 'node:child_process';
import path from 'node:path';

const result = spawnSync('dotnet', ['build', 'services/clm-expression-compiler/ClmExpressionCompiler.csproj', '--nologo'], {
    stdio: 'inherit', env: { ...process.env,
        DOTNET_CLI_HOME: process.env.DOTNET_CLI_HOME || path.resolve('build/.dotnet'),
        NUGET_PACKAGES: process.env.NUGET_PACKAGES || path.resolve('build/.nuget'),
        DOTNET_NOLOGO: 'true', DOTNET_CLI_TELEMETRY_OPTOUT: 'true',
    },
});
if (result.error) console.error('The variable tracer requires the .NET 10 SDK to build its C# analyzer.');
process.exit(result.status ?? 1);
