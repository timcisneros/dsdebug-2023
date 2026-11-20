using System.Collections.Immutable;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

// Local, non-executing batch analysis used by the tracer. Keep stdout JSON-only.
if (args.Contains("--name-keys"))
{
    // A host override enabling invariant-globalization mode silently changes
    // these comparisons to ordinal behavior. Never return misleading keys.
    if (!StringComparer.InvariantCultureIgnoreCase.Equals("é", "e\u0301") ||
        StringComparer.InvariantCultureIgnoreCase.Equals("Ａ", "A"))
        throw new InvalidOperationException("Linguistic name comparison is unavailable.");
    var names = System.Text.Json.JsonSerializer.Deserialize<string[]>(await Console.In.ReadToEndAsync()) ?? [];
    if (names.Length > 4096 || names.Any(name => name is null || name.Length > 100_000) || names.Sum(name => name.Length) > 1_000_000)
        throw new ArgumentException("Name batch exceeds the size limit.");
    var compare = System.Globalization.CultureInfo.InvariantCulture.CompareInfo;
    var keys = names.Select(name => Convert.ToBase64String(compare.GetSortKey(name,
        System.Globalization.CompareOptions.IgnoreCase).KeyData));
    Console.Write(System.Text.Json.JsonSerializer.Serialize(keys));
    return;
}

if (args.Contains("--trace"))
{
    var json = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
    var requests = System.Text.Json.JsonSerializer.Deserialize<ExpressionRequest[]>(await Console.In.ReadToEndAsync(), json) ?? [];
    if (requests.Length > 128 || requests.Sum(r => (r.Code?.Length ?? 0) + (r.AdditionalCode?.Length ?? 0)) > 1_000_000)
        throw new ArgumentException("Trace batch exceeds the source limit.");
    var analyzer = new VariableReferenceAnalyzer();
    var results = requests.Select(analyzer.Analyze).ToArray();
    Console.Write(System.Text.Json.JsonSerializer.Serialize(results, json));
    return;
}

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(options =>
    options.Limits.MaxRequestBodySize = 256 * 1024);
builder.Services.AddSingleton<ClmExpressionCompiler>();

var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapPost(
    "/expression",
    async (
        HttpRequest httpRequest,
        ExpressionRequest request,
        ClmExpressionCompiler compiler,
        CancellationToken cancellationToken) =>
    {
        var configuredToken =
            Environment.GetEnvironmentVariable("DSDEBUG_COMPILER_TOKEN");
        if (!string.IsNullOrEmpty(configuredToken))
        {
            var suppliedToken = httpRequest.Headers.Authorization.ToString();
            if (!CryptographicOperations.FixedTimeEquals(
                    Encoding.UTF8.GetBytes(suppliedToken),
                    Encoding.UTF8.GetBytes($"Bearer {configuredToken}")))
            {
                return Results.Unauthorized();
            }
        }

        var result = await compiler.CompileAsync(request, cancellationToken);
        return Results.Ok(result);
    });
app.Run();

public sealed record ExpressionRequest(
    string? Code,
    string? ReturnType,
    string? AdditionalCode);

public sealed record ExpressionResult(bool Success, string Error);

public sealed class ClmExpressionCompiler
{
    private const int MaxSourceLength = 100_000;
    private static readonly TimeSpan CompilationTimeout =
        TimeSpan.FromSeconds(5);
    private static readonly ImmutableArray<MetadataReference> References =
        CreateReferences();
    private static readonly string[] DisallowedNamespaces =
    [
        "System.Reflection",
        "System.Activator",
        "System.IO",
        "System.Net",
        "System.Threading",
        "System.Diagnostics",
        "System.CodeDom",
        "System.Runtime",
        "System.Security",
        "System.Environment",
        "FxResources.System",
    ];
    private readonly SemaphoreSlim _compilationSlots =
        new(Math.Max(1, Environment.ProcessorCount));

    public async Task<ExpressionResult> CompileAsync(
        ExpressionRequest request,
        CancellationToken cancellationToken = default)
    {
        await _compilationSlots.WaitAsync(cancellationToken);
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(
                cancellationToken);
            timeout.CancelAfter(CompilationTimeout);
            var code = request.Code ?? "";
            var additionalCode = request.AdditionalCode ?? "";
            if (code.Length + additionalCode.Length > MaxSourceLength)
            {
                return Failure(
                    "Expression code is limited to 100,000 characters.");
            }

            var source = BuildSource(
                QualifyClmHostCalls(code),
                additionalCode);
            var syntaxTree = CSharpSyntaxTree.ParseText(
                source,
                new CSharpParseOptions(LanguageVersion.CSharp14),
                cancellationToken: timeout.Token);
            var restrictedNamespace = FindRestrictedNamespace(syntaxTree);
            if (restrictedNamespace is not null)
            {
                return Failure(
                    $"Namespace '{restrictedNamespace}' is not allowed in CLM expressions.");
            }

            var compilation = CSharpCompilation.Create(
                $"DSDebugExpression_{Guid.NewGuid():N}",
                [syntaxTree],
                References,
                new CSharpCompilationOptions(
                    OutputKind.DynamicallyLinkedLibrary,
                    optimizationLevel: OptimizationLevel.Release,
                    allowUnsafe: false,
                    checkOverflow: true,
                    concurrentBuild: true));
            var diagnostics = compilation
                .GetDiagnostics(timeout.Token)
                .Where(diagnostic =>
                    diagnostic.Severity == DiagnosticSeverity.Error)
                .OrderBy(diagnostic =>
                    diagnostic.Location.SourceSpan.Start)
                .ToArray();
            if (diagnostics.Length == 0)
            {
                return new ExpressionResult(true, "");
            }

            return Failure(
                "Compilation failed: " +
                string.Join(", ", diagnostics.Select(FormatDiagnostic)));
        }
        catch (OperationCanceledException)
            when (!cancellationToken.IsCancellationRequested)
        {
            return Failure("Expression compilation timed out.");
        }
        finally
        {
            _compilationSlots.Release();
        }
    }

    private static string BuildSource(string code, string additionalCode) =>
        $$"""
        #nullable enable
        using System;
        using System.Text;
        using System.Text.Json;
        using System.Text.Json.Nodes;
        using System.Xml;

        namespace ADEXS.ExpressionCompilationService.Templates.Model
        {
            public sealed class WorkflowContext
            {
                public string GetVariableValue(string variableName) =>
                    string.Empty;
            }
        }

        namespace ADEXS.ExpressionCompilationService.Templates
        {
            using ADEXS.ExpressionCompilationService.Templates.Model;

            public sealed class UserMetaExpression
            {
                private WorkflowContext? _context;

                public object? MetaFunction(WorkflowContext context)
                {
                    _context = context;
        #line 1 "Expression"
        {{code}};
        #line default
                }

        #line 1 "SystemFunctions"
        {{additionalCode}}
        #line default
            }
        }
        """;

    private static string QualifyClmHostCalls(string code) =>
        Regex.Replace(
            code,
            @"(?<![\w.])GetVariableValue(?=\s*\()",
            "_context.GetVariableValue",
            RegexOptions.CultureInvariant);

    private static string? FindRestrictedNamespace(SyntaxTree syntaxTree)
    {
        var root = syntaxTree.GetRoot();
        var names = root
            .DescendantNodes()
            .Select(node => node switch
            {
                UsingDirectiveSyntax usingDirective =>
                    usingDirective.Name?.ToString(),
                QualifiedNameSyntax qualifiedName =>
                    qualifiedName.ToString(),
                MemberAccessExpressionSyntax memberAccess =>
                    memberAccess.ToString(),
                _ => null,
            })
            .Where(name => !string.IsNullOrWhiteSpace(name));

        return names
            .Select(name => name!.Replace("global::", "", StringComparison.Ordinal))
            .SelectMany(name => DisallowedNamespaces.Where(
                restricted =>
                    name.Equals(restricted, StringComparison.Ordinal) ||
                    name.StartsWith(
                        restricted + ".",
                        StringComparison.Ordinal)))
            .FirstOrDefault();
    }

    private static string FormatDiagnostic(Diagnostic diagnostic)
    {
        var lineSpan = diagnostic.Location.GetMappedLineSpan();
        var line = lineSpan.StartLinePosition.Line + 1;
        var column = lineSpan.StartLinePosition.Character + 1;
        return $"({line}:{column}) {diagnostic.GetMessage()}";
    }

    private static ExpressionResult Failure(string error) =>
        new(false, error);

    private static ImmutableArray<MetadataReference> CreateReferences()
    {
        var trustedAssemblies =
            AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string;
        if (string.IsNullOrWhiteSpace(trustedAssemblies))
        {
            throw new InvalidOperationException(
                "The .NET trusted platform assemblies are unavailable.");
        }

        return trustedAssemblies
            .Split(Path.PathSeparator)
            .Select(path =>
                (MetadataReference)MetadataReference.CreateFromFile(path))
            .ToImmutableArray();
    }
}
