#!/usr/bin/env bash
set -euo pipefail

if ! dotnet --version 2>/dev/null | grep -q '^10\.'; then
    sdk_dir="$PWD/build/.dotnet-sdk"
    mkdir -p "$sdk_dir"
    curl --fail --silent --show-error --location https://dot.net/v1/dotnet-install.sh \
        --output "$sdk_dir/dotnet-install.sh"
    bash "$sdk_dir/dotnet-install.sh" --channel 10.0 --install-dir "$sdk_dir" --no-path
    export DOTNET_ROOT="$sdk_dir"
    export PATH="$sdk_dir:$PATH"
fi

export DOTNET_CLI_HOME="${DOTNET_CLI_HOME:-$PWD/build/.dotnet}"
export NUGET_PACKAGES="${NUGET_PACKAGES:-$PWD/build/.nuget}"
export DOTNET_NOLOGO=true
export DOTNET_CLI_TELEMETRY_OPTOUT=true

output="$PWD/build/vercel-expression-analyzer"
dotnet publish services/clm-expression-compiler/ClmExpressionCompiler.csproj \
    --configuration Release --runtime linux-x64 --self-contained true \
    -p:DebugType=None \
    --output "$output"

# Include the build image's ICU libraries for the native name comparer.
icu_libraries=$(ldconfig -p)
for library in libicudata libicui18n libicuuc; do
    location=$(awk -v name="$library" '
        $1 ~ ("^" name "\\.so\\.[0-9]+$") && /x86-64/ && !found++ { print $NF }
    ' <<<"$icu_libraries")
    if [[ -z "$location" ]]; then
        printf 'Unable to find the x64 %s library.\n' "$library" >&2
        exit 1
    fi
    cp --dereference "$location" "$output/"
done
