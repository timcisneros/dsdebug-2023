using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

// These declarations provide symbol identities, not a CLM runtime emulator.
// Only the host members verified by the CLM compiler fixtures are interpreted.
public sealed class VariableReferenceAnalyzer
{
    // Each projected value keeps its own argument environment. Reusing a
    // selector in a pipeline must not bind its parameter to a later invocation.
    private sealed class Bindings : Dictionary<ISymbol, ExpressionSyntax>
    {
        public readonly Dictionary<ISymbol, ProjectedValue> ScopedValues = new(SymbolEqualityComparer.Default);
        public readonly Dictionary<ISymbol, ConstantExpressionEvaluator.Constant?> Scalars = new(SymbolEqualityComparer.Default);
        public Bindings(IEqualityComparer<ISymbol> comparer) : base(comparer) { }
        public Bindings(Bindings source, IEqualityComparer<ISymbol> comparer) : base(source, comparer)
        {
            foreach (var pair in source.ScopedValues) ScopedValues[pair.Key] = pair.Value;
            foreach (var pair in source.Scalars) Scalars[pair.Key] = pair.Value;
        }
        public new ExpressionSyntax this[ISymbol symbol]
        {
            get => base[symbol];
            set { base[symbol] = value; ScopedValues.Remove(symbol); Scalars.Remove(symbol); }
        }
        public void Bind(ISymbol symbol, ProjectedValue value, ConstantExpressionEvaluator.Constant? scalar)
        {
            this[symbol] = value.Value;
            ScopedValues[symbol] = value;
            Scalars[symbol] = scalar;
        }
        public void Merge(Bindings? other)
        {
            if (other == null) return;
            foreach (var pair in other) this[pair.Key] = pair.Value;
            foreach (var pair in other.ScopedValues) ScopedValues[pair.Key] = pair.Value;
            foreach (var pair in other.Scalars) Scalars[pair.Key] = pair.Value;
        }
    }
    [Flags]
    private enum CallableUse { None = 0, Invoked = 1, Escaped = 2 }
    private sealed record ProjectedValue(ExpressionSyntax Value, Bindings? Arguments);
    private sealed record StoredValue(ExpressionSyntax Value, SyntaxNode At, Bindings Arguments);
    private sealed record RefStorage(List<StoredValue> Values, bool RetainsInput);
    private sealed record ContainerEffect(ExpressionSyntax Container, ExpressionSyntax? Value, Bindings? Arguments,
        SyntaxNode Operation, IReadOnlyList<SyntaxNode> Position, bool Definite, ElementAccessExpressionSyntax? Element = null);
    private sealed record StoredElement(ExpressionSyntax Value, Bindings? Arguments,
        SyntaxNode At, IReadOnlyList<SyntaxNode> Position);
    private sealed record IteratorSource(InvocationExpressionSyntax Creation, ExpressionSyntax Cursor, SyntaxNode Declaration,
        Bindings Arguments, bool OneToOne = true, bool ExhaustsSource = true, long? Limit = null,
        IReadOnlyList<ProjectedValue>? Selectors = null);
    private sealed record LoopIteration(List<StatementSyntax> Statements, bool Break,
        Bindings Arguments, IReadOnlyList<ProjectionExecution>? Projections = null);
    private sealed record ProjectionExecution(SyntaxNode Declaration, Bindings Arguments);
    private sealed record IterationValue(ProjectedValue Value, ConstantExpressionEvaluator.Constant? Scalar,
        IReadOnlyList<ProjectionExecution> Projections);
    private sealed record ValueSources(List<(ExpressionSyntax Argument, bool Conditional)> Origins, bool Unresolved = false, bool Indirect = false,
        Dictionary<ISymbol, ValueSources>? Members = null, ITypeSymbol? CopyType = null, IReadOnlyList<ITypeSymbol>? ReceiverTypes = null)
    {
        public static readonly ValueSources Empty = new([]);
        public static readonly ValueSources Unknown = new([], true);
        // A computation uses a workflow value without proving that its result is
        // the same object. Retain that relationship for unresolved operations,
        // but never attribute a later mutation of the result to an input variable.
        public static readonly ValueSources Computed = new([], false, true);
        public bool Relevant => Unresolved || Indirect || Origins.Count > 0 || Members?.Values.Any(value => value.Relevant) == true;
        public bool Shared => Unresolved || Origins.Count > 0 || Members?.Values.Any(value => value.Shared) == true;
        public ValueSources Member(ISymbol member) => Members?.GetValueOrDefault(member) ?? this with { Members = null, CopyType = null, ReceiverTypes = null };
        public ValueSources AsConditional() => new(Origins.Select(origin => (origin.Argument, true)).ToList(), Unresolved, Indirect,
            Members?.ToDictionary(pair => pair.Key, pair => pair.Value.AsConditional(), SymbolEqualityComparer.Default), CopyType, ReceiverTypes);
    }
    private const string Host = """
        using System;
        using System.Xml;
        using System.Linq;
        using System.Text;
        using System.Collections.Generic;
        namespace DSHost {
          public class Variable { public object Value { get; set; } public string ValueString { get; set; } }
          public class XmlVariable { public XmlElement Value { get; set; } public string ValueString { get; set; } }
          public class Variables { public Variable this[string name] { get => null; set {} } }
          public class XmlVariables { public XmlVariable this[string name] { get => null; set {} } }
          public class Context { public Variables Variables; public XmlVariables XmlVariables; public string GetVariableValue(string name) => null; }
        }
        public class Expression {
          public object Run(DSHost.Context _context) {
            string GetVariableValue(string name) => _context.GetVariableValue(name);
        """;
    private static readonly MetadataReference[] References =
        ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!).Split(Path.PathSeparator)
        .Select(path => MetadataReference.CreateFromFile(path)).ToArray();

    public object Analyze(ExpressionRequest request)
    {
        var code = request.Code ?? "";
        var extra = request.AdditionalCode ?? "";
        if (code.Length + extra.Length > 100_000)
            return new { references = Array.Empty<object>(), diagnostics = new[] {
                new { code = "expression-limit", message = "Expression exceeds the 100,000 character analysis limit.", part = "code", offset = 0, line = 1, column = 1 }
            }};
        var prefix = Host + "\n";
        // CLM adds a terminator immediately after Code. Do not insert a newline
        // first: a trailing line comment also swallows CLM's terminator.
        // Keep it outside the original source span so locations remain exact.
        var middle = ";\n}\n";
        var source = prefix + code + middle + extra + "\n}";
        var tree = CSharpSyntaxTree.ParseText(source, new CSharpParseOptions(LanguageVersion.CSharp14));
        var compilation = CSharpCompilation.Create("Trace", [tree], References,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        var model = compilation.GetSemanticModel(tree);
        var constants = new ConstantExpressionEvaluator(compilation, model);
        var root = tree.GetRoot();
        var bindingErrors = model.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error && d.Location.IsInSource)
            .Select(d => d.Location.SourceSpan).ToArray();
        var nodes = root.DescendantNodes().Where(n => (
            n.SpanStart >= prefix.Length && n.Span.End <= prefix.Length + code.Length ||
            n.SpanStart >= prefix.Length + code.Length + middle.Length &&
            n.Span.End <= prefix.Length + code.Length + middle.Length + extra.Length) &&
            !n.AncestorsAndSelf().OfType<InvocationExpressionSyntax>().Any(call =>
                call.Expression is IdentifierNameSyntax id && id.Identifier.ValueText == "nameof" &&
                model.GetOperation(call) is Microsoft.CodeAnalysis.Operations.INameOfOperation)).ToArray();
        var refs = new List<Dictionary<string, object?>>();
        var issues = new List<Dictionary<string, object?>>();
        var issued = new HashSet<(int, string)>();
        var consumed = new HashSet<SyntaxNode>();
        var handledLookups = new HashSet<SyntaxNode>();
        var lookupArguments = new Dictionary<InvocationExpressionSyntax, ExpressionSyntax>();
        var bindingSymbols = new Dictionary<ISymbol, int>(SymbolEqualityComparer.Default);
        var executionPhases = new Dictionary<SyntaxNode, (SyntaxNode Loop, int Phase)>();
        var expandedRegions = new Dictionary<SyntaxNode, SyntaxNode>();
        var projectedRegions = new Dictionary<SyntaxNode, IReadOnlyList<SyntaxNode>>();
        var plannedExecutions = new HashSet<SyntaxNode>();
        var resolvingIterators = new HashSet<(ExpressionSyntax, string)>();
        SyntaxNode ExecutionPhase(SyntaxNode loop, int phase)
        {
            var marker = SyntaxFactory.EmptyStatement();
            executionPhases[marker] = (loop, phase);
            return marker;
        }
        int PositionPart(SyntaxNode node) => executionPhases.TryGetValue(node, out var execution) ? int.MinValue + execution.Phase : node.SpanStart;
        bool UnexpandedLoopBody(SyntaxNode node, IReadOnlyList<SyntaxNode> position) => node.AncestorsAndSelf().Any(region =>
            expandedRegions.TryGetValue(region, out var site) &&
            !position.Any(part => executionPhases.TryGetValue(part, out var execution) && execution.Loop == site) ||
            projectedRegions.TryGetValue(region, out var sites) && sites.All(plannedExecutions.Contains) &&
            !position.Any(part => executionPhases.TryGetValue(part, out var execution) && sites.Contains(execution.Loop)));
        string BindingKey(Bindings? arguments, HashSet<Bindings>? seen = null)
        {
            if (arguments == null) return "";
            seen ??= [];
            if (!seen.Add(arguments)) return "cycle";
            var key = string.Join(';', arguments.Select(pair => {
                if (!bindingSymbols.TryGetValue(pair.Key, out var id)) bindingSymbols[pair.Key] = id = bindingSymbols.Count;
                var value = arguments.Scalars.TryGetValue(pair.Key, out var scalar) && scalar != null ? scalar.Key :
                    arguments.ScopedValues.TryGetValue(pair.Key, out var projected) ? $"{projected.Value.SpanStart}[{BindingKey(projected.Arguments, seen)}]" :
                    pair.Value.SpanStart.ToString();
                return (Id: id, Value: value);
            }).OrderBy(pair => pair.Id).Select(pair => $"{pair.Id}:{pair.Value}"));
            seen.Remove(arguments);
            return key;
        }
        var hostLookupConflict = nodes.OfType<LocalFunctionStatementSyntax>().Any(function =>
            function.Identifier.ValueText == "GetVariableValue" && function.SpanStart < prefix.Length + code.Length);
        var replacedSymbols = nodes.OfType<ExpressionSyntax>()
            .Where(e => AssignmentTarget(e).Parent is AssignmentExpressionSyntax assignment && assignment.Left == AssignmentTarget(e))
            .Select(e => model.GetSymbolInfo(e).Symbol)
            .Concat(nodes.OfType<ArgumentSyntax>().Where(a => a.RefKindKeyword.Kind() is SyntaxKind.RefKeyword or SyntaxKind.OutKeyword)
                .Select(a => model.GetSymbolInfo(a.Expression).Symbol))
            .Concat(nodes.OfType<RefExpressionSyntax>().Select(r => model.GetSymbolInfo(r.Expression).Symbol))
            .Where(s => s != null).ToHashSet(SymbolEqualityComparer.Default);
        var contextReassigned = replacedSymbols.Any(s => IsHost(s, "Functions", "_context"));

        Dictionary<string, object?> Locate(SyntaxNode node)
        {
            var inCode = node.SpanStart < prefix.Length + code.Length;
            var offset = node.SpanStart - (inCode ? prefix.Length : prefix.Length + code.Length + middle.Length);
            var text = inCode ? code : extra;
            offset = Math.Clamp(offset, 0, text.Length);
            var before = text[..offset];
            return new() { ["part"] = inCode ? "code" : "additionalCode", ["offset"] = offset,
                ["line"] = before.Count(c => c == '\n') + 1, ["column"] = offset - before.LastIndexOf('\n') };
        }
        void Issue(SyntaxNode node, string id, string message, string? access = null)
        {
            if (!issued.Add((node.SpanStart, id))) return;
            var item = Locate(node); item["code"] = id; item["message"] = message;
            if (access != null) item["access"] = access;
            issues.Add(item);
        }
        bool IsHost(ISymbol? symbol, string type, string name) =>
            symbol != null && symbol.Name == name && symbol.DeclaringSyntaxReferences.Any(r => r.Span.End <= Host.Length) &&
            (symbol.ContainingType?.ToDisplayString() == "DSHost." + type || type == "Functions" &&
                symbol.ContainingType?.Name == "Expression" && (symbol is IParameterSymbol && name == "_context" ||
                symbol is IMethodSymbol { MethodKind: MethodKind.LocalFunction } && name == "GetVariableValue"));
        bool IsLookup(ISymbol? symbol) => IsHost(symbol, "Functions", "GetVariableValue") || IsHost(symbol, "Context", "GetVariableValue");
        bool IsValue(ISymbol? symbol) => symbol?.Name is "Value" or "ValueString" &&
            (IsHost(symbol, "Variable", symbol.Name) || IsHost(symbol, "XmlVariable", symbol.Name));
        bool XmlProperty(IPropertySymbol property) => property.DeclaringSyntaxReferences.Length == 0 &&
            property.ContainingType.ToDisplayString() is "System.Xml.XmlDocument" or "System.Xml.XmlNode" or
                "System.Xml.XmlLinkedNode" or "System.Xml.XmlElement" or "System.Xml.XmlAttribute" or
                "System.Xml.XmlNodeList" or "System.Xml.XmlAttributeCollection";
        // These DOM properties return nodes/collections in the same XML tree.
        // Arbitrary getters, including user overrides, are not identity mappings.
        bool PropertyProjection(IPropertySymbol property, ExpressionSyntax expression) => XmlProperty(property) && (property.MetadataName is
            "DocumentElement" or "ParentNode" or "OwnerDocument" or "OwnerElement" or "FirstChild" or "LastChild" or
            "NextSibling" or "PreviousSibling" or "PreviousText" or "ChildNodes" or "Attributes" or "Item" or "ItemOf") &&
            !OverridesProperty(property, expression);
        bool OverridesProperty(IPropertySymbol property, ExpressionSyntax expression)
        {
            if (!property.IsVirtual && !property.IsOverride && !property.IsAbstract) return false;
            var receiver = ValueReceiver(expression);
            if (receiver == null) return false;
            var types = RetrievedValues(receiver, new(SymbolEqualityComparer.Default)).ReceiverTypes ?? [];
            foreach (var type in types.OfType<INamedTypeSymbol>())
                for (var current = type; current != null; current = current.BaseType)
                    foreach (var candidate in current.GetMembers(property.Name).OfType<IPropertySymbol>())
                        for (var overridden = candidate.OverriddenProperty; overridden != null; overridden = overridden.OverriddenProperty)
                            if (SymbolEqualityComparer.Default.Equals(overridden.OriginalDefinition, property.OriginalDefinition) &&
                                candidate.DeclaringSyntaxReferences.Length > 0) return true;
            return false;
        }
        bool KnownPropertyRead(IPropertySymbol property, ExpressionSyntax expression) => property.DeclaringSyntaxReferences.Length == 0 &&
            (property.ContainingType.SpecialType == SpecialType.System_String && property.MetadataName is "Length" or "Chars" ||
             property.ContainingType.SpecialType == SpecialType.System_Array && property.Name is "Length" or "LongLength" or "Rank" ||
             property.ContainingType.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T && property.Name is "HasValue" or "Value" ||
             property.ContainingType.ToDisplayString() is "System.DateTime" or "System.DateTimeOffset" or "System.TimeSpan" ||
             XmlProperty(property) && !OverridesProperty(property, expression) &&
             (property.Type.SpecialType != SpecialType.None || property.Type.TypeKind == TypeKind.Enum));
        bool ScalarValue(ITypeSymbol? type) => type != null &&
            (type.TypeKind == TypeKind.Enum || type.SpecialType is
                SpecialType.System_Boolean or SpecialType.System_Char or SpecialType.System_String or
                SpecialType.System_SByte or SpecialType.System_Byte or SpecialType.System_Int16 or SpecialType.System_UInt16 or
                SpecialType.System_Int32 or SpecialType.System_UInt32 or SpecialType.System_Int64 or SpecialType.System_UInt64 or
                SpecialType.System_IntPtr or SpecialType.System_UIntPtr or SpecialType.System_Single or SpecialType.System_Double or
                SpecialType.System_Decimal or SpecialType.System_DateTime ||
             type.DeclaringSyntaxReferences.Length == 0 && type.ToDisplayString() is "System.DateTimeOffset" or "System.TimeSpan" ||
             type is INamedTypeSymbol nullable && nullable.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T &&
                ScalarValue(nullable.TypeArguments[0]));
        bool XmlSelection(IMethodSymbol? method) => method?.DeclaringSyntaxReferences.Length == 0 &&
            method.ContainingType.ToDisplayString() == "System.Xml.XmlNode" && method.Name is "SelectSingleNode" or "SelectNodes";
        bool ValueProjection(IPropertySymbol property, ExpressionSyntax expression) => PropertyProjection(property, expression) ||
            property.ContainingType.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T &&
            property.Name == "Value" && !ScalarValue(property.Type);
        bool AutoProperty(IPropertySymbol property) => !property.IsStatic && !property.IsAbstract && !property.IsVirtual && !property.IsOverride &&
            property.DeclaringSyntaxReferences.Any(reference => reference.GetSyntax() is PropertyDeclarationSyntax { ExpressionBody: null, AccessorList: not null } declaration &&
                declaration.AccessorList.Accessors.Count > 0 && declaration.AccessorList.Accessors.All(accessor =>
                    accessor.Body == null && accessor.ExpressionBody == null && !accessor.SemicolonToken.IsMissing));
        // Unboxing and by-value returns detach scalar-only structs as well as
        // primitive values. Ref fields and unknown storage keep their sources.
        bool DetachedValue(ITypeSymbol? type, HashSet<ITypeSymbol>? visiting = null)
        {
            if (type?.IsValueType != true) return false;
            if (ScalarValue(type)) return true;
            if (type is INamedTypeSymbol nullable && nullable.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T)
                return DetachedValue(nullable.TypeArguments[0], visiting);
            if (type is not INamedTypeSymbol structure || structure.DeclaringSyntaxReferences.Length == 0) return false;
            visiting ??= new(SymbolEqualityComparer.Default);
            if (!visiting.Add(type)) return false;
            return structure.GetMembers().OfType<IFieldSymbol>().Where(field => !field.IsStatic).All(field =>
                field.RefKind == RefKind.None && (ScalarValue(field.Type) || DetachedValue(field.Type, new(visiting, SymbolEqualityComparer.Default))));
        }
        ValueSources CopiedValue(ValueSources source, ITypeSymbol? type) => type?.IsValueType != true ? source :
            DetachedValue(type) ? source.Relevant ? ValueSources.Computed : source : source with { CopyType = type };
        IEnumerable<ValueSources> Contents(ValueSources source, bool copied = false, ITypeSymbol? type = null, HashSet<ITypeSymbol>? visiting = null)
        {
            type ??= copied ? source.CopyType : null;
            if (type is INamedTypeSymbol nullable && nullable.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T)
                type = nullable.TypeArguments[0];
            // A copied struct retains references in its fields, not its original
            // storage. Enumerate actual storage (including auto-property backing
            // fields); custom getters are not additional stored values.
            if (type is INamedTypeSymbol { IsValueType: true } structure && !ScalarValue(type) &&
                structure.DeclaringSyntaxReferences.Length > 0)
            {
                visiting ??= new(SymbolEqualityComparer.Default);
                if (!visiting.Add(type)) { yield return ValueSources.Unknown; yield break; }
                foreach (var field in structure.GetMembers().OfType<IFieldSymbol>().Where(field => !field.IsStatic))
                {
                    if (ScalarValue(field.Type)) continue;
                    var value = source.Member(field.AssociatedSymbol ?? field);
                    if (field.RefKind != RefKind.None) { yield return value; continue; }
                    foreach (var nested in Contents(value, true, field.Type, new(visiting, SymbolEqualityComparer.Default))) yield return nested;
                }
                // Unresolved replacements cannot be made precise by knowing a type.
                if (source.Unresolved) yield return ValueSources.Unknown;
                yield break;
            }
            yield return source;
            foreach (var member in source.Members?.Values.AsEnumerable() ?? [])
                foreach (var nested in Contents(member, copied)) yield return nested;
        }
        ValueSources JoinSources(IEnumerable<ValueSources> inputs)
        {
            var branches = inputs.ToArray();
            var keys = branches.Where(branch => branch.Members != null).SelectMany(branch => branch.Members!.Keys).Distinct(SymbolEqualityComparer.Default);
            var members = keys.ToDictionary(key => key, key => JoinSources(branches.Select(branch => branch.Member(key))), SymbolEqualityComparer.Default);
            return new(branches.SelectMany(branch => branch.Origins).Select(origin => origin.Argument).Distinct()
                .Select(argument => (argument, true)).ToList(), branches.Any(branch => branch.Unresolved), branches.Any(branch => branch.Indirect),
                members.Count == 0 ? null : members,
                branches.Select(branch => branch.CopyType).Distinct(SymbolEqualityComparer.Default).Count() == 1 ? branches[0].CopyType : null,
                branches.SelectMany(branch => branch.ReceiverTypes ?? []).Distinct<ITypeSymbol>(SymbolEqualityComparer.Default).ToArray());
        }
        ValueSources SetMember(ValueSources source, IReadOnlyList<ISymbol> path, ValueSources value, int index = 0)
        {
            if (index == path.Count) return value;
            var member = path[index];
            var members = source.Members == null ? new Dictionary<ISymbol, ValueSources>(SymbolEqualityComparer.Default)
                : new(source.Members, SymbolEqualityComparer.Default);
            members[member] = index == path.Count - 1 ? value : SetMember(source.Member(member), path, value, index + 1);
            return source with { Members = members };
        }
        ExpressionSyntax? ValueReceiver(ExpressionSyntax expression) => expression switch {
            MemberAccessExpressionSyntax member => member.Expression,
            ElementAccessExpressionSyntax element => element.Expression,
            MemberBindingExpressionSyntax or ElementBindingExpressionSyntax => expression.Ancestors()
                .OfType<ConditionalAccessExpressionSyntax>().FirstOrDefault(c => c.WhenNotNull.Span.Contains(expression.Span))?.Expression,
            IdentifierNameSyntax name when name.Parent is AssignmentExpressionSyntax { Parent: InitializerExpressionSyntax { Parent: BaseObjectCreationExpressionSyntax creation } } assignment &&
                assignment.Left == name => creation,
            _ => null,
        };
        bool HasBindingErrors(SyntaxNode node) => bindingErrors.Any(span => node.Span.Contains(span));
        ISymbol? Symbol(SyntaxNode node) => model.GetSymbolInfo(node).Symbol;
        ExpressionSyntax Unwrap(ExpressionSyntax expression)
        {
            while (expression is ParenthesizedExpressionSyntax p) expression = p.Expression;
            return expression;
        }
        SyntaxNode Outer(SyntaxNode node)
        {
            while (node.Parent is ParenthesizedExpressionSyntax) node = node.Parent;
            return node;
        }
        SyntaxNode AssignmentTarget(SyntaxNode node)
        {
            node = Outer(node);
            while (node.Parent is ArgumentSyntax argument && argument.Parent is TupleExpressionSyntax tuple)
                node = Outer(tuple);
            return node;
        }
        // Follow only local aliases with one initializer and no assignments or
        // ref/out uses anywhere in this expression, including nested functions.
        ExpressionSyntax? Alias(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (Symbol(expression) is not ILocalSymbol local || !visiting.Add(local)) return null;
            var declaration = local.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
            foreach (var use in nodes.OfType<IdentifierNameSyntax>().Where(n => SymbolEqualityComparer.Default.Equals(Symbol(n), local)))
            {
                var outer = AssignmentTarget(use);
                if (outer.Parent is RefExpressionSyntax ||
                    outer.Parent is AssignmentExpressionSyntax assignment && assignment.Left == outer ||
                    outer.Parent is PrefixUnaryExpressionSyntax prefixUse && (prefixUse.IsKind(SyntaxKind.PreIncrementExpression) || prefixUse.IsKind(SyntaxKind.PreDecrementExpression)) ||
                    outer.Parent is PostfixUnaryExpressionSyntax postfixUse && (postfixUse.IsKind(SyntaxKind.PostIncrementExpression) || postfixUse.IsKind(SyntaxKind.PostDecrementExpression)) ||
                    outer.Parent is ArgumentSyntax argument && argument.RefKindKeyword.Kind() is SyntaxKind.RefKeyword or SyntaxKind.OutKeyword)
                    return null;
            }
            if (declaration is VariableDeclaratorSyntax { Initializer: not null } variable)
                return variable.Initializer.Value;
            return null;
        }
        ExpressionSyntax? LookupMethod(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (expression is InvocationExpressionSyntax || HasBindingErrors(expression)) return null;
            // CLM accepts the bare call shorthand, but not a bare method group.
            // Delegates require the actual context method.
            if (IsHost(Symbol(expression), "Functions", "GetVariableValue")) return null;
            if (IsLookup(Symbol(expression))) return expression;
            if (expression is MemberAccessExpressionSyntax member &&
                Symbol(member) is IMethodSymbol { MethodKind: MethodKind.DelegateInvoke })
                return LookupMethod(member.Expression, visiting);
            if (expression is CastExpressionSyntax cast && model.GetTypeInfo(cast).Type?.TypeKind == TypeKind.Delegate)
                return LookupMethod(cast.Expression, visiting);
            if (expression is BaseObjectCreationExpressionSyntax creation &&
                model.GetTypeInfo(creation).Type?.TypeKind == TypeKind.Delegate && creation.ArgumentList?.Arguments.Count == 1)
                return LookupMethod(creation.ArgumentList.Arguments[0].Expression, visiting);
            var alias = Alias(expression, visiting);
            return alias == null ? null : LookupMethod(alias, visiting);
        }
        bool DelegateIsUsed(ILocalSymbol local, HashSet<ISymbol> visiting)
        {
            if (!visiting.Add(local)) return false;
            foreach (var use in nodes.OfType<IdentifierNameSyntax>().Where(n => SymbolEqualityComparer.Default.Equals(Symbol(n), local)))
            {
                var outer = AssignmentTarget(use);
                if (outer.Parent is AssignmentExpressionSyntax assignment && assignment.Left == outer) continue;
                var copy = use.Ancestors().OfType<VariableDeclaratorSyntax>().FirstOrDefault();
                if (copy?.Initializer != null && model.GetDeclaredSymbol(copy) is ILocalSymbol copied &&
                    LookupMethod(copy.Initializer.Value, new(SymbolEqualityComparer.Default)) != null)
                {
                    if (DelegateIsUsed(copied, visiting)) return true;
                    continue;
                }
                return true;
            }
            return false;
        }
        ExpressionSyntax? Receiver(ExpressionSyntax method)
        {
            if (method is MemberAccessExpressionSyntax member) return member.Expression;
            if (method is MemberBindingExpressionSyntax)
                return method.Ancestors().OfType<ConditionalAccessExpressionSyntax>()
                    .FirstOrDefault(c => c.WhenNotNull.Span.Contains(method.Span))?.Expression;
            return null;
        }
        bool Context(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (IsHost(Symbol(expression), "Functions", "_context")) return !contextReassigned;
            var alias = Alias(expression, visiting);
            return alias != null && Context(alias, visiting);
        }
        bool Collection(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (expression is MemberAccessExpressionSyntax member &&
                (IsHost(Symbol(member), "Context", "Variables") || IsHost(Symbol(member), "Context", "XmlVariables")) &&
                !replacedSymbols.Contains(Symbol(member)) &&
                Context(member.Expression, visiting)) return true;
            var alias = Alias(expression, visiting);
            return alias != null && Collection(alias, visiting);
        }
        var indexBindings = new Dictionary<ElementAccessExpressionSyntax, bool>();
        bool BoundIndexer(ElementAccessExpressionSyntax index)
        {
            if (indexBindings.TryGetValue(index, out var valid)) return valid;
            // Roslyn can still bind .Value on an invalid indexer through error
            // recovery. Require the indexer itself to bind to the verified host
            // property before accepting its target, including through aliases.
            // Captured CLM calls establish positional arguments, not their names.
            valid = Symbol(index) is IPropertySymbol { IsIndexer: true } property &&
                (IsHost(property, "Variables", property.Name) || IsHost(property, "XmlVariables", property.Name)) && !HasBindingErrors(index) &&
                index.ArgumentList.Arguments.Count == 1 &&
                index.ArgumentList.Arguments.All(a => a.NameColon == null && a.RefKindKeyword.IsKind(SyntaxKind.None));
            indexBindings[index] = valid;
            if (!valid) Issue(index, "unresolved-host-indexer", "The variable indexer could not be resolved.");
            return valid;
        }
        ElementAccessExpressionSyntax? Handle(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (expression is ElementAccessExpressionSyntax index && Collection(index.Expression, visiting))
                return BoundIndexer(index) ? index : null;
            var alias = Alias(expression, visiting);
            return alias == null ? null : Handle(alias, visiting);
        }
        // Value locals need per-use resolution. The stricter Alias helper above
        // remains appropriate for host identities and lookup delegates.
        SyntaxNode? FunctionScope(SyntaxNode node) => node.Ancestors().FirstOrDefault(n =>
            n is BaseMethodDeclarationSyntax or LocalFunctionStatementSyntax or AnonymousFunctionExpressionSyntax);
        bool IsLoop(SyntaxNode node) => node is ForStatementSyntax or CommonForEachStatementSyntax or WhileStatementSyntax or DoStatementSyntax;
        int[]? TuplePath(SyntaxNode target, SyntaxNode leaf)
        {
            if (target == leaf || target is ExpressionSyntax expression && Unwrap(expression) == leaf) return [];
            if (target is DeclarationExpressionSyntax declaration) return TuplePath(declaration.Designation, leaf);
            if (target is ParenthesizedExpressionSyntax parentheses) return TuplePath(parentheses.Expression, leaf);
            var children = target switch {
                TupleExpressionSyntax tuple => tuple.Arguments.Select(a => (SyntaxNode)a.Expression).ToArray(),
                ParenthesizedVariableDesignationSyntax designation => designation.Variables.Cast<SyntaxNode>().ToArray(),
                _ => [],
            };
            for (var i = 0; i < children.Length; i++)
                if (children[i].Span.Contains(leaf.Span) && TuplePath(children[i], leaf) is { } path) return [i, ..path];
            return null;
        }
        int? TupleOrdinal(ISymbol symbol)
        {
            if (symbol is not IFieldSymbol field || !field.ContainingType.IsTupleType) return null;
            var fields = field.ContainingType.TupleElements;
            for (var i = 0; i < fields.Length; i++)
                if (SymbolEqualityComparer.Default.Equals(fields[i].CorrespondingTupleField ?? fields[i], field.CorrespondingTupleField ?? field)) return i;
            return null;
        }
        ExpressionSyntax? TupleSource(SyntaxNode target, ExpressionSyntax source, SyntaxNode leaf)
        {
            if (TuplePath(target, leaf) is not { } path) return null;
            var values = TupleProjection(source, path, []);
            return values.Count == 1 ? values[0].Value : null;
        }
        (ExpressionSyntax? Value, bool Conditional, bool Unsupported) InitialValue(ILocalSymbol local)
        {
            var declaration = local.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
            if (declaration is VariableDeclaratorSyntax variable)
                return (variable.Initializer?.Value, false, false);
            if (declaration is SingleVariableDesignationSyntax designation)
            {
                var deconstruction = designation.Ancestors().OfType<AssignmentExpressionSyntax>()
                    .FirstOrDefault(a => a.Left.Span.Contains(designation.Span));
                if (deconstruction != null)
                {
                    var value = TupleSource(deconstruction.Left, deconstruction.Right, designation);
                    return (value ?? deconstruction.Right, false, value == null);
                }
                var pattern = designation.Ancestors().OfType<PatternSyntax>().LastOrDefault();
                var whole = designation.Parent == pattern && pattern is VarPatternSyntax or DeclarationPatternSyntax;
                if (pattern?.Parent is IsPatternExpressionSyntax test) return (test.Expression, true, !whole);
                if (pattern?.Parent is SwitchExpressionArmSyntax arm && arm.Parent is SwitchExpressionSyntax selection)
                    return (selection.GoverningExpression, true, !whole);
                if (pattern?.Parent is CasePatternSwitchLabelSyntax label && label.Parent?.Parent is SwitchStatementSyntax statement)
                    return (statement.Expression, true, !whole);
            }
            if (declaration is ForEachStatementSyntax each) return (each.Expression, true, true);
            return (null, false, false);
        }
        var valueUses = nodes.OfType<ExpressionSyntax>().Where(n =>
            (n is IdentifierNameSyntax or MemberAccessExpressionSyntax or MemberBindingExpressionSyntax or ElementAccessExpressionSyntax &&
            Symbol(n) is ILocalSymbol or IFieldSymbol or IPropertySymbol &&
            !(n.Parent is MemberAccessExpressionSyntax member && member.Name == n) &&
            !(n.Parent is MemberBindingExpressionSyntax binding && binding.Name == n)) ||
            n is InvocationExpressionSyntax && Symbol(n) is IMethodSymbol method &&
                (method.MethodKind is MethodKind.LocalFunction or MethodKind.DelegateInvoke || XmlSelection(method)) && !IsLookup(method)).ToArray();
        var usesBySymbol = valueUses
            .GroupBy(n => Symbol(n)!, SymbolEqualityComparer.Default)
            .ToDictionary(group => group.Key, group => group.ToArray(), SymbolEqualityComparer.Default);
        var parameterUses = nodes.OfType<IdentifierNameSyntax>().Where(node => Symbol(node) is IParameterSymbol)
            .GroupBy(node => Symbol(node)!, SymbolEqualityComparer.Default)
            .ToDictionary(group => group.Key, group => group.Cast<ExpressionSyntax>().ToArray(), SymbolEqualityComparer.Default);
        // A declared helper is not a source of writes to every object of its
        // parameter type. Follow source references from the expression entry,
        // including method groups and callbacks, before importing its effects.
        var referencedFunctions = new HashSet<ISymbol>(SymbolEqualityComparer.Default);
        var functionReferences = nodes.OfType<ExpressionSyntax>().Where(expression =>
            !(expression.Parent is MemberAccessExpressionSyntax member && member.Name == expression) &&
            !(expression.Parent is MemberBindingExpressionSyntax binding && binding.Name == expression)).Select(expression => (
            Expression: expression,
            Target: Symbol(expression) as IMethodSymbol,
            Scope: FunctionScope(expression)))
            .Where(reference => reference.Target != null).ToArray();
        var resolvingReachability = new HashSet<SyntaxNode>();
        bool ReferencedFunction(SyntaxNode? function)
        {
            if (function == null || function.SpanStart < prefix.Length) return true;
            if (function is not AnonymousFunctionExpressionSyntax lambda)
                return model.GetDeclaredSymbol(function) is not IMethodSymbol method || referencedFunctions.Contains(method.OriginalDefinition);
            if (!resolvingReachability.Add(lambda)) return false;
            try { return ReferencedFunction(FunctionScope(lambda)) && DelegateUsage(lambda, new(SymbolEqualityComparer.Default)) != CallableUse.None; }
            finally { resolvingReachability.Remove(lambda); }
        }
        bool UnboundFunctionEffects(SyntaxNode function)
        {
            if (function.SpanStart < prefix.Length) return true;
            if (IteratorFunction(function))
                return nodes.OfType<InvocationExpressionSyntax>().Any(call => SourceFunction(call) == function &&
                    ReferencedFunction(FunctionScope(call)) && DeferredEscapes(call, new(SymbolEqualityComparer.Default)));
            if (function is AnonymousFunctionExpressionSyntax lambda)
                return DelegateUsage(lambda, new(SymbolEqualityComparer.Default)).HasFlag(CallableUse.Escaped);
            if (model.GetDeclaredSymbol(function) is not IMethodSymbol { IsVirtual: false, IsAbstract: false, IsOverride: false, IsAsync: false } method)
                return true;
            return functionReferences.Any(reference => SymbolEqualityComparer.Default.Equals(reference.Target!.OriginalDefinition, method.OriginalDefinition) &&
                ReferencedFunction(reference.Scope) && DelegateUsage(reference.Expression, new(SymbolEqualityComparer.Default)).HasFlag(CallableUse.Escaped));
        }
        var resolvingReturnedUses = new HashSet<(SyntaxNode, string)>();
        CallableUse ReturnedDelegateUsage(SyntaxNode returning, HashSet<ISymbol> seen,
            Bindings? arguments, Dictionary<SyntaxNode, InvocationExpressionSyntax>? callers)
        {
            if (callers?.TryGetValue(returning, out var returnedAt) == true)
                return DelegateUsage(returnedAt, seen, arguments, callers);
            if (returning is not AnonymousFunctionExpressionSyntax lambda) return CallableUse.Escaped;
            var key = (returning, BindingKey(arguments));
            if (!resolvingReturnedUses.Add(key)) return CallableUse.Escaped;
            try
            {
                var usage = DelegateUsage(lambda, new(seen, SymbolEqualityComparer.Default), arguments, callers);
                if (usage == CallableUse.None || usage.HasFlag(CallableUse.Escaped)) return usage;
                var result = CallableUse.None;
                var found = false;
                foreach (var call in nodes.OfType<InvocationExpressionSyntax>())
                    foreach (var (declaration, _, bindings, _) in SourceCalls(call, null))
                    {
                        if (declaration != lambda || arguments?.Any(binding => bindings.TryGetValue(binding.Key, out var value) && value != binding.Value) == true) continue;
                        found = true;
                        result |= DelegateUsage(call, new(seen, SymbolEqualityComparer.Default), arguments, callers);
                    }
                return found ? result : CallableUse.Escaped;
            }
            finally { resolvingReturnedUses.Remove(key); }
        }
        CallableUse StoredContainerDelegateUsage(ILocalSymbol storage, ExpressionSyntax origin,
            Bindings? arguments, HashSet<ISymbol>? seen = null)
        {
            seen ??= new(SymbolEqualityComparer.Default);
            if (!seen.Add(storage)) return CallableUse.None;
            var original = StorageRoots(origin, [], arguments);
            var result = CallableUse.None;
            foreach (var use in usesBySymbol.GetValueOrDefault(storage) ?? [])
            {
                if (!ReferencedFunction(FunctionScope(use))) continue;
                if (Replacement(use) is AssignmentExpressionSyntax replacement && replacement.IsKind(SyntaxKind.SimpleAssignmentExpression)) continue;
                if (Outer(use).Parent is ElementAccessExpressionSyntax element)
                {
                    if (Replacement(element) is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression)) continue;
                    var values = new List<StoredElement>();
                    var preciseList = false;
                    RelatedCallableStorage(element.Expression, element, new(SymbolEqualityComparer.Default), new(SymbolEqualityComparer.Default),
                        ElementIndex(element, arguments), element, values.Add, arguments, preciseContainer: () => preciseList = true);
                    bool Known(ExpressionSyntax value) => value is AnonymousFunctionExpressionSyntax || value.IsKind(SyntaxKind.NullLiteralExpression) ||
                        value is IdentifierNameSyntax or MemberAccessExpressionSyntax && Symbol(value) is IMethodSymbol;
                    bool Same(ExpressionSyntax left, ExpressionSyntax right) => left == right ||
                        Symbol(left) is IMethodSymbol first && Symbol(right) is IMethodSymbol second && SymbolEqualityComparer.Default.Equals(first, second);
                    // Resolve the slot at the read, before following casts, saved
                    // delegates, Invoke calls or other consumers of that value.
                    if ((preciseList || StableCallableArray(element, element, arguments)) && original.Count > 0 && original.All(Known) &&
                        values.Count > 0 && values.All(value => Known(value.Value)) &&
                        !values.Any(value => original.Any(input => Same(value.Value, input)))) continue;
                    result |= DelegateUsage(element, new(SymbolEqualityComparer.Default), arguments);
                    continue;
                }
                if (Outer(use).Parent is EqualsValueClauseSyntax { Parent: VariableDeclaratorSyntax variable } &&
                    model.GetDeclaredSymbol(variable) is ILocalSymbol alias && (alias.Type is IArrayTypeSymbol || ListType(alias.Type)))
                {
                    result |= StoredContainerDelegateUsage(alias, origin, arguments, new(seen, SymbolEqualityComparer.Default));
                    continue;
                }
                if (Outer(use).Parent is MemberAccessExpressionSyntax listMember && listMember.Expression == Outer(use) &&
                    !HasBindingErrors(listMember) && Symbol(listMember) is { DeclaringSyntaxReferences.Length: 0 } listMemberSymbol &&
                    ListType(listMemberSymbol.ContainingType) &&
                    (listMemberSymbol is IPropertySymbol { Name: "Count" or "Capacity" } ||
                     listMemberSymbol is IMethodSymbol { Name: "Add" or "Insert" or "Clear" or "RemoveAt" or "RemoveRange" or "Reverse" })) continue;
                if (Outer(use).Parent is MemberAccessExpressionSyntax member && Symbol(member) is IPropertySymbol property &&
                    KnownPropertyRead(property, member) && ScalarValue(property.Type)) continue;
                result |= CallableUse.Escaped;
            }
            return result;
        }
        CallableUse StoredDelegateUsage(ISymbol symbol, HashSet<ISymbol> seen, ExpressionSyntax origin,
            Bindings? arguments, Dictionary<SyntaxNode, InvocationExpressionSyntax>? callers)
        {
            if (!seen.Add(symbol)) return CallableUse.None;
            var result = CallableUse.None;
            foreach (var use in (symbol is IParameterSymbol ? parameterUses : usesBySymbol).GetValueOrDefault(symbol) ?? [])
            {
                if (!ReferencedFunction(FunctionScope(use))) continue;
                if (Replacement(use) is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression)) continue;
                // A use of a later replacement does not invoke the original
                // callback. Keep unknown targets; exclude only established ones.
                var inputs = StorageRoots(use, [], arguments);
                var original = StorageRoots(origin, [], arguments);
                bool KnownTarget(ExpressionSyntax target) => target is AnonymousFunctionExpressionSyntax ||
                    target.IsKind(SyntaxKind.NullLiteralExpression) || target is IdentifierNameSyntax or MemberAccessExpressionSyntax && Symbol(target) is IMethodSymbol;
                bool SameTarget(ExpressionSyntax left, ExpressionSyntax right) => left == right ||
                    Symbol(left) is IMethodSymbol first && Symbol(right) is IMethodSymbol second && SymbolEqualityComparer.Default.Equals(first, second);
                if (inputs.Count > 0 && original.Count > 0 && inputs.All(KnownTarget) && original.All(KnownTarget) &&
                    !inputs.Any(input => original.Any(target => SameTarget(input, target)))) continue;
                result |= DelegateUsage(use, new(seen, SymbolEqualityComparer.Default), arguments, callers);
            }
            return result;
        }
        CallableUse DelegateUsage(ExpressionSyntax expression, HashSet<ISymbol> seen,
            Bindings? arguments = null, Dictionary<SyntaxNode, InvocationExpressionSyntax>? callers = null)
        {
            var outer = Outer(expression);
            if (outer.Parent is CastExpressionSyntax cast && BuiltInCast(cast)) return DelegateUsage(cast, seen, arguments, callers);
            if (outer.Parent is ArgumentSyntax { Parent: ArgumentListSyntax { Parent: BaseObjectCreationExpressionSyntax creation } } &&
                model.GetTypeInfo(creation).Type?.TypeKind == TypeKind.Delegate && !HasBindingErrors(creation)) return DelegateUsage(creation, seen, arguments, callers);
            if (outer.Parent is InvocationExpressionSyntax call && call.Expression == outer) return CallableUse.Invoked;
            if (outer.Parent is MemberAccessExpressionSyntax member && Symbol(member) is IMethodSymbol { MethodKind: MethodKind.DelegateInvoke })
                return DelegateUsage(member, seen, arguments, callers);
            // Observing a delegate does not execute its body. Follow returned
            // metadata/lists, since their later use can still invoke the target.
            if (outer.Parent is MemberAccessExpressionSyntax observed && observed.Expression == outer && !HasBindingErrors(observed))
            {
                if (Symbol(observed) is IPropertySymbol property && KnownPropertyRead(property, observed) && ScalarValue(property.Type))
                    return CallableUse.None;
                if (Symbol(observed) is IPropertySymbol { Name: "Target" or "Method", DeclaringSyntaxReferences.Length: 0 } metadata &&
                    metadata.ContainingType.SpecialType == SpecialType.System_Delegate) return DelegateUsage(observed, seen, arguments, callers);
                if (Symbol(observed) is IMethodSymbol { Name: "GetInvocationList", DeclaringSyntaxReferences.Length: 0 } inspection &&
                    inspection.ContainingType.SpecialType is SpecialType.System_Delegate or SpecialType.System_MulticastDelegate &&
                    Outer(observed).Parent is InvocationExpressionSyntax inspectionCall) return DelegateUsage(inspectionCall, seen, arguments, callers);
                if (Symbol(observed) is IMethodSymbol { Name: "ToString" or "GetHashCode" or "GetType", Parameters.Length: 0, DeclaringSyntaxReferences.Length: 0 } observation &&
                    observation.ContainingType.SpecialType is SpecialType.System_Object or SpecialType.System_Delegate or SpecialType.System_MulticastDelegate)
                    return CallableUse.None;
            }
            if (outer.Parent is ArgumentSyntax argument && argument.Parent?.Parent is InvocationExpressionSyntax receiving &&
                model.GetOperation(receiving) is IInvocationOperation operation && !HasBindingErrors(receiving))
            {
                if (operation.TargetMethod is { Name: "ReferenceEquals", IsStatic: true, DeclaringSyntaxReferences.Length: 0 } comparison &&
                    comparison.ContainingType.SpecialType == SpecialType.System_Object) return CallableUse.None;
                if (ListOperation(receiving) is { Name: "Add" or "Insert" } insertion &&
                    insertion.Inputs.GetValueOrDefault("item") == expression && Symbol(insertion.Container) is ILocalSymbol list)
                    return StoredContainerDelegateUsage(list, expression, arguments);
                if (LinqEnumeration(receiving) is { Lazy: true })
                    return EmptySequence(receiving) || DeferredUsage(receiving, new(SymbolEqualityComparer.Default)) == CallableUse.None
                        ? CallableUse.None : CallableUse.Escaped;
                if (SourceFunction(receiving) is { } helper && operation.Arguments.FirstOrDefault(input => input.Syntax == argument)?.Parameter?.OriginalDefinition is { } parameter)
                {
                    var sites = callers == null ? new Dictionary<SyntaxNode, InvocationExpressionSyntax>() : new(callers);
                    sites[helper] = receiving;
                    return StoredDelegateUsage(parameter, seen, expression, CallArguments(receiving, arguments), sites);
                }
            }
            if ((outer.Parent is ReturnStatementSyntax or ArrowExpressionClauseSyntax ||
                outer.Parent is AnonymousFunctionExpressionSyntax lambda && lambda.Body == outer) && FunctionScope(outer) is { } returning)
                return ReturnedDelegateUsage(returning, seen, arguments, callers);
            if (outer.Parent is InitializerExpressionSyntax initializer &&
                (initializer.IsKind(SyntaxKind.ArrayInitializerExpression) || initializer.IsKind(SyntaxKind.CollectionInitializerExpression)))
            {
                var array = initializer.Parent is ArrayCreationExpressionSyntax or ImplicitArrayCreationExpressionSyntax or BaseObjectCreationExpressionSyntax ? initializer.Parent : initializer;
                if (array.Parent is EqualsValueClauseSyntax { Parent: VariableDeclaratorSyntax variable } &&
                    model.GetDeclaredSymbol(variable) is ILocalSymbol storage && (storage.Type is IArrayTypeSymbol || ListType(storage.Type)))
                    return StoredContainerDelegateUsage(storage, expression, arguments);
            }
            if (outer is InvocationExpressionSyntax && outer.Parent is ExpressionStatementSyntax && !HasBindingErrors(outer)) return CallableUse.None;
            ILocalSymbol? stored = outer.Parent switch {
                EqualsValueClauseSyntax { Parent: VariableDeclaratorSyntax variable } => model.GetDeclaredSymbol(variable) as ILocalSymbol,
                AssignmentExpressionSyntax assignment when assignment.Right == outer && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) => Symbol(assignment.Left) as ILocalSymbol,
                _ => null,
            };
            if (stored == null) return CallableUse.Escaped;
            return StoredDelegateUsage(stored, seen, expression, arguments, callers);
        }
        // Find uses which can replace a local's value. Property/index assignments
        // mutate the retrieved object and are deliberately not replacements.
        SyntaxNode? Replacement(ExpressionSyntax use)
        {
            if (Mutation(use) is SyntaxNode mutation) return mutation;
            var outer = Outer(use);
            if (outer.Parent is ArgumentSyntax argument && argument.RefKindKeyword.Kind() is SyntaxKind.RefKeyword or SyntaxKind.OutKeyword)
                return argument.Parent?.Parent;
            return outer.Parent is RefExpressionSyntax reference ? reference : null;
        }
        (SyntaxNode? Write, IReadOnlyList<ISymbol>? Path, bool Invalidate) LocalChange(ExpressionSyntax use)
        {
            if (Replacement(use) is { } replacement) return (replacement, null, false);
            var path = new List<ISymbol>();
            var current = Outer(use);
            while (current.Parent is MemberAccessExpressionSyntax member && member.Expression == current &&
                model.GetTypeInfo((ExpressionSyntax)current).Type?.IsValueType == true)
            {
                var symbol = Symbol(member);
                // A non-readonly struct method/accessor can replace its receiver's
                // members. A previously known replacement cannot survive that call.
                if (symbol is IMethodSymbol { IsStatic: false, IsReadOnly: false } method && method.ContainingType.IsValueType &&
                    Outer(member).Parent is InvocationExpressionSyntax invocation && invocation.Expression == Outer(member))
                    return (invocation, path, true);
                if (symbol is IPropertySymbol { IsStatic: false } accessor && !AutoProperty(accessor) && !KnownPropertyRead(accessor, member) &&
                    (Mutation(member) == null ? accessor.GetMethod : accessor.SetMethod) is { IsReadOnly: false })
                    return (Mutation(member) ?? member, path, true);
                if (symbol is not IFieldSymbol { IsStatic: false, RefKind: RefKind.None } &&
                    !(symbol is IPropertySymbol property && AutoProperty(property))) break;
                path.Add(symbol!);
                if (Replacement(member) is { } write)
                {
                    // Scalar fields cannot carry an alias of a workflow object.
                    // Their local updates are handled by Access, without changing
                    // the source of other members in this struct copy.
                    return ScalarValue(model.GetTypeInfo(member).Type) ? (null, null, false) : (write, path, false);
                }
                // A value returned by an auto-property or readonly field is a
                // defensive copy for a subsequent non-readonly member call.
                if (symbol is IPropertySymbol or IFieldSymbol { IsReadOnly: true }) break;
                current = Outer(member);
            }
            return (null, null, false);
        }
        List<ProjectedValue> TupleProjection(ExpressionSyntax source, IReadOnlyList<int> path,
            HashSet<(ExpressionSyntax, string)> seen, Bindings? arguments = null)
        {
            source = Unwrap(source);
            var parameters = new HashSet<(ISymbol, Bindings?)>();
            while (Symbol(source) is { } parameter && (parameter is IParameterSymbol || arguments?.ScopedValues.ContainsKey(parameter) == true) && parameters.Add((parameter, arguments)) &&
                arguments?.TryGetValue(parameter, out var supplied) == true &&
                !((parameter is IParameterSymbol ? parameterUses : usesBySymbol).GetValueOrDefault(parameter) ?? []).Any(use => Replacement(use) != null))
            {
                var projected = arguments.ScopedValues.GetValueOrDefault(parameter);
                source = Unwrap(supplied);
                if (projected != null) arguments = projected.Arguments;
            }
            if (model.GetConversion(source).IsUserDefined) return [];
            if (path.Count == 0) return [new(source, arguments)];
            if (!seen.Add((source, string.Join('/', path)))) return [];
            List<ProjectedValue> Project(ExpressionSyntax value, IReadOnlyList<int>? selected = null) => TupleProjection(value, selected ?? path, new(seen), arguments);
            if (source is TupleExpressionSyntax tuple)
                return path[0] < tuple.Arguments.Count ? Project(tuple.Arguments[path[0]].Expression, path.Skip(1).ToArray()) : [];
            if (source is ConditionalExpressionSyntax conditional) return [..Project(conditional.WhenTrue), ..Project(conditional.WhenFalse)];
            if (source is InvocationExpressionSyntax call && SourceFunction(call) is { } helper)
            {
                var returns = FunctionBody(helper) is ExpressionSyntax body ? new[] { body } :
                    helper.DescendantNodes().OfType<ReturnStatementSyntax>().Where(result => FunctionScope(result) == helper)
                        .Select(result => result.Expression).OfType<ExpressionSyntax>();
                var bindings = CallArguments(call, arguments);
                return returns.SelectMany(returned => TupleProjection(returned, path, new(seen), bindings)).Distinct().ToList();
            }
            if (source is MemberAccessExpressionSyntax member && Symbol(member) is { } field && TupleOrdinal(field) is { } ordinal)
                return Project(member.Expression, new[] { ordinal }.Concat(path).ToArray());
            if (Symbol(source) is not ILocalSymbol local) return [];
            var initial = InitialValue(local).Value;
            var values = initial == null ? new List<ProjectedValue>() : Project(initial);
            var changes = (usesBySymbol.GetValueOrDefault(local) ?? []).Select(use => (Use: use, Change: LocalChange(use)))
                .Where(item => item.Change.Write != null).OrderBy(item => item.Change.Write!.SpanStart).ToArray();
            var scope = FunctionScope(source);
            var nonSequential = changes.Any(item => FunctionScope(item.Use) != scope ||
                item.Use.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(source.Span))) ||
                nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == scope);
            foreach (var (use, change) in changes)
            {
                var write = change.Write!;
                if (write.Span.Contains(source.Span) || !nonSequential && write.SpanStart >= source.SpanStart) continue;
                if (write is not AssignmentExpressionSyntax assignment) continue;
                var changedPath = change.Path?.Select(TupleOrdinal).ToArray() ?? [];
                if (changedPath.Any(index => index == null) || changedPath.Length > path.Count ||
                    changedPath.Where((index, i) => index != path[i]).Any()) continue;
                var assigned = TuplePath(assignment.Left, change.Path == null ? use : assignment.Left) is { } targetPath
                    ? TupleProjection(assignment.Right, targetPath.Concat(path.Skip(changedPath.Length)).ToArray(), new(seen), arguments) : [];
                var ordered = !nonSequential && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) && !HasBindingErrors(assignment) &&
                    assignment.Parent is ExpressionStatementSyntax { Parent: BlockSyntax block } && block.Span.Contains(source.Span);
                if (ordered) values.Clear();
                values.AddRange(assigned);
            }
            return values.Distinct().ToList();
        }
        ValueSources LocalSources(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            if (Symbol(expression) is not ILocalSymbol local) return ValueSources.Empty;
            var initial = InitialValue(local);
            var declaration = local.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
            if (declaration == null) return ValueSources.Empty;
            var state = initial.Value == null ? ValueSources.Empty : RetrievedValues(initial.Value, new(visiting, SymbolEqualityComparer.Default));
            if (initial.Unsupported && state.Relevant) state = ValueSources.Unknown;
            if (initial.Conditional) state = state.AsConditional();
            var scope = FunctionScope(expression);
            var writes = usesBySymbol.GetValueOrDefault(local) ?? [];
            var replacements = writes.Select(use => (Use: use, Local: LocalChange(use)))
                .Select(item => (item.Use, item.Local.Write, item.Local.Path, item.Local.Invalidate))
                .Where(item => item.Write != null).OrderBy(item => item.Write!.SpanStart).ToArray();
            // Closures, back edges, and jumps invalidate lexical ordering. Keep a
            // concrete unresolved use rather than associating it with an old value.
            var nonSequential = replacements.Any(item => FunctionScope(item.Use) != scope ||
                item.Use.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(expression.Span) && !loop.Span.Contains(declaration.Span))) ||
                (replacements.Length > 0 && nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == scope));
            if (nonSequential)
            {
                var relevant = state.Relevant || replacements.Any(item => item.Write is AssignmentExpressionSyntax assignment &&
                    RetrievedValues(assignment.Right, new(visiting, SymbolEqualityComparer.Default)).Relevant);
                return relevant ? local.RefKind == RefKind.None ? CopiedValue(ValueSources.Unknown, local.Type) : ValueSources.Unknown : ValueSources.Empty;
            }
            foreach (var (use, write, path, invalidate) in replacements)
            {
                // Assignment RHS and all call arguments are evaluated before the
                // replacement. A later reassignment cannot erase an earlier use.
                if (write!.SpanStart >= expression.SpanStart || write.Span.Contains(expression.Span)) continue;
                if (path != null)
                {
                    var prior = path.Aggregate(state, (source, member) => source.Member(member));
                    var memberStatement = write.Parent as ExpressionStatementSyntax;
                    var orderedMember = memberStatement?.Parent is SyntaxNode memberBlock && memberBlock is BlockSyntax or SwitchSectionSyntax &&
                        memberBlock.Span.Contains(expression.Span) && FunctionScope(write) == FunctionScope(expression);
                    var assignedMember = !invalidate && write is AssignmentExpressionSyntax memberAssignment && memberAssignment.IsKind(SyntaxKind.SimpleAssignmentExpression)
                        ? RetrievedValues(memberAssignment.Right, new(visiting, SymbolEqualityComparer.Default))
                        : prior.Relevant || write is ExpressionSyntax operation && RetrievedValues(operation, new(visiting, SymbolEqualityComparer.Default)).Relevant
                            ? ValueSources.Unknown : ValueSources.Empty;
                    if (!invalidate && write is AssignmentExpressionSyntax coalesce && coalesce.IsKind(SyntaxKind.CoalesceAssignmentExpression))
                    {
                        assignedMember = JoinSources([prior, RetrievedValues(coalesce.Right, new(visiting, SymbolEqualityComparer.Default))]);
                    }
                    state = SetMember(state, path, orderedMember && !HasBindingErrors(write) ? assignedMember :
                        prior.Relevant || assignedMember.Relevant ? ValueSources.Unknown : ValueSources.Empty);
                    continue;
                }
                var assigned = write is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression)
                    ? TupleSource(assignment.Left, assignment.Right, use) : null;
                var next = assigned == null ? ValueSources.Empty : RetrievedValues(assigned, new(visiting, SymbolEqualityComparer.Default));
                var localUpdate = LocalOnlyUpdate(use, write);
                if (localUpdate)
                {
                    var right = write is AssignmentExpressionSyntax update
                        ? RetrievedValues(update.Right, new(visiting, SymbolEqualityComparer.Default)) : ValueSources.Empty;
                    next = write.IsKind(SyntaxKind.CoalesceAssignmentExpression)
                        ? JoinSources([state, right])
                        : state.Relevant || right.Relevant ? ValueSources.Computed : ValueSources.Empty;
                }
                var statement = write.Parent as ExpressionStatementSyntax;
                var ordered = statement?.Parent is SyntaxNode block && block is BlockSyntax or SwitchSectionSyntax && block.Span.Contains(expression.Span) &&
                    FunctionScope(write) == FunctionScope(expression);
                if ((assigned != null || localUpdate) && ordered) state = next;
                else if (state.Relevant || next.Relevant) state = ValueSources.Unknown;
            }
            if (local.RefKind != RefKind.None || initial.Unsupported) return state;
            return CopiedValue(state, local.Type);
        }
        ValueSources MemberSources(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            var member = Symbol(expression);
            if (member is not IFieldSymbol and not IPropertySymbol) return ValueSources.Empty;
            return MemberValues(expression).SelectMany(value => StoredExpressions(value, [])).Any(value =>
                RetrievedValues(value, new(visiting, SymbolEqualityComparer.Default)).Relevant)
                ? ValueSources.Unknown : ValueSources.Empty;
        }
        IReadOnlyList<SyntaxNode> PositionAt(SyntaxNode expression, IReadOnlyList<SyntaxNode> position)
        {
            var scope = FunctionScope(expression);
            for (var i = position.Count - 1; i >= 0; i--)
                if (FunctionScope(position[i]) == scope) return [..position.Take(i), expression];
            return [expression];
        }
        bool EvaluatedBeforeOperation(IReadOnlyList<SyntaxNode> operation, IReadOnlyList<SyntaxNode> use)
        {
            for (var i = 0; i < Math.Min(operation.Count, use.Count); i++)
                if (operation[i] != use[i]) return operation[i] is InvocationExpressionSyntax invocation && invocation.ArgumentList.Span.Contains(use[i].Span) ||
                    operation[i] is AssignmentExpressionSyntax assignment && assignment.Span.Contains(use[i].Span);
            return false;
        }
        bool OrderedExecution(SyntaxNode operation, SyntaxNode use)
        {
            var statement = operation.AncestorsAndSelf().OfType<StatementSyntax>().FirstOrDefault();
            if (statement is not (ExpressionStatementSyntax or LocalDeclarationStatementSyntax or CommonForEachStatementSyntax or WhileStatementSyntax) ||
                !AlwaysReached(statement, operation)) return false;
            while (statement.Parent is BlockSyntax block)
            {
                if (block.Span.Contains(use.Span)) return true;
                // Braces and checked contexts do not condition execution.
                if (block.Parent is CheckedStatementSyntax checkedBlock) statement = checkedBlock;
                else if (block.Parent is BlockSyntax) statement = block;
                else return false;
            }
            return false;
        }
        IEnumerable<ExpressionSyntax> StoredExpressions(StoredElement stored, HashSet<(ExpressionSyntax, string)> seen) =>
            StoredElements(stored, seen).Select(value => value.Value);
        IEnumerable<StoredElement> StoredElements(StoredElement stored, HashSet<(ExpressionSyntax, string)> seen)
        {
            var key = (stored.Value, string.Join('/', stored.Position.Select(PositionPart)) + ":" + BindingKey(stored.Arguments));
            if (!seen.Add(key)) yield break;
            // Parameter substitution must retain a member read, its receiver,
            // and the position where the argument was evaluated. Flattening it
            // into all writes to that member merges objects and future values.
            foreach (var projected in StorageValues(stored.Value, [], stored.Arguments, preserveMembers: true, position: stored.Position))
            {
                var value = projected.Value;
                var position = PositionAt(value, stored.Position);
                if (Symbol(value) is { DeclaringSyntaxReferences.Length: > 0 } member && member is IFieldSymbol or IPropertySymbol && !IsValue(member))
                {
                    foreach (var input in MemberValues(value, projected.Arguments, position))
                        foreach (var result in StoredElements(input, new(seen))) yield return result;
                }
                else yield return new(value, projected.Arguments, stored.At, position);
            }
        }
        ExpressionSyntax? BoundReceiver(ExpressionSyntax expression, Bindings? arguments = null)
        {
            var receiver = ValueReceiver(expression);
            if (receiver != null && receiver is not ThisExpressionSyntax and not BaseExpressionSyntax) return receiver;
            var declaration = expression.Ancestors().OfType<BaseMethodDeclarationSyntax>().FirstOrDefault();
            return declaration != null && model.GetDeclaredSymbol(declaration) is IMethodSymbol method &&
                arguments?.TryGetValue(method.OriginalDefinition, out var instance) == true ? instance : receiver;
        }
        IEnumerable<ContainerEffect> MemberAssignments(SyntaxNode node, Bindings? arguments,
            HashSet<(SyntaxNode, string)> methods, IReadOnlyList<SyntaxNode>? position = null, bool definite = true)
        {
            position ??= [node];
            if (UnexpandedLoopBody(node, position)) yield break;
            if (node is AssignmentExpressionSyntax assignment)
                foreach (var target in assignment.Left.DescendantNodesAndSelf().OfType<ExpressionSyntax>().Where(target =>
                    (target is IdentifierNameSyntax or MemberAccessExpressionSyntax or MemberBindingExpressionSyntax or ElementAccessExpressionSyntax) &&
                    Symbol(target) is IFieldSymbol or IPropertySymbol && Replacement(target) == assignment &&
                    !(target.Parent is MemberAccessExpressionSyntax member && member.Name == target)))
                    foreach (var value in TuplePath(assignment.Left, target) is { } path ? TupleProjection(assignment.Right, path, [], arguments) : [new ProjectedValue(assignment.Right, arguments)])
                        yield return new(target, value.Value, value.Arguments, assignment, position, definite);
            foreach (var (declaration, operations, bindings, established, phase) in ExecutedBodies(node, arguments, position))
            {
                var key = (declaration, BindingKey(bindings));
                if (!methods.Add(key)) continue;
                foreach (var operation in operations)
                    foreach (var write in MemberAssignments(operation, bindings, methods,
                        phase == null ? [..position, operation] : [..position, phase, operation], definite && established && AlwaysReached(declaration, operation)))
                        yield return write;
                methods.Remove(key);
            }
        }
        int ComparePosition(IReadOnlyList<SyntaxNode> left, IReadOnlyList<SyntaxNode> right)
        {
            for (var i = 0; i < Math.Min(left.Count, right.Count); i++)
            {
                var difference = PositionPart(left[i]).CompareTo(PositionPart(right[i]));
                if (difference != 0) return difference;
            }
            return left.Count.CompareTo(right.Count);
        }
        IEnumerable<StoredElement> MemberValues(ExpressionSyntax expression, Bindings? arguments = null,
            IReadOnlyList<SyntaxNode>? position = null)
        {
            position ??= [expression];
            var member = Symbol(expression)!;
            if (expression is MemberAccessExpressionSyntax tupleMember && TupleOrdinal(member) is { } ordinal)
                return TupleProjection(tupleMember.Expression, [ordinal], [], arguments)
                    .Select(value => new StoredElement(value.Value, value.Arguments, expression, position));
            var sequential = new List<StoredElement>();
            var uncertain = new List<StoredElement>();
            foreach (var declaration in member.DeclaringSyntaxReferences.Select(r => r.GetSyntax()))
            {
                var initializer = declaration switch {
                    VariableDeclaratorSyntax field => field.Initializer,
                    PropertyDeclarationSyntax property => property.Initializer,
                    _ => null,
                };
                if (initializer != null) sequential.Add(new(initializer.Value, arguments, initializer.Value, PositionAt(initializer.Value, position)));
            }
            var scope = FunctionScope(position[0]);
            var jumps = nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == scope);
            var events = nodes.Where(node => node is AssignmentExpressionSyntax or InvocationExpressionSyntax or CommonForEachStatementSyntax or WhileStatementSyntax)
                .SelectMany(node => MemberAssignments(node, null, []))
                .Where(write => SymbolEqualityComparer.Default.Equals(Symbol(write.Container)?.OriginalDefinition, member.OriginalDefinition)).ToList();
            events.Sort((left, right) => ComparePosition(left.Position, right.Position));
            foreach (var effect in events)
            {
                // A query declared before its consumers was visited before its
                // execution plans existed. Discard that unbound duplicate now.
                if (UnexpandedLoopBody(effect.Operation, effect.Position)) continue;
                var use = effect.Container;
                var top = effect.Position[0];
                if (FunctionScope(top) != scope && !ReferencedFunction(FunctionScope(top))) continue;
                // Calls with source bodies are expanded at their invocation, with
                // captured variables resolved there. Only an escaped function can
                // also contribute effects without that invocation context.
                if (FunctionScope(top) is { } function && function != scope && !UnboundFunctionEffects(function)) continue;
                // A parameterized receiver belongs to each invocation. Its
                // unbound method body must not merge those separate objects.
                var receiver = BoundReceiver(use, effect.Arguments);
                if (FunctionScope(top) != scope && events.Any(bound => bound.Operation == effect.Operation && FunctionScope(bound.Position[0]) == scope) &&
                    (FunctionScope(top) is AnonymousFunctionExpressionSyntax lambda && !DelegateUsage(lambda, new(SymbolEqualityComparer.Default)).HasFlag(CallableUse.Escaped) ||
                     receiver == null || StorageRoots(receiver, [], effect.Arguments).Any(root => Symbol(root) is IParameterSymbol || root is ThisExpressionSyntax or BaseExpressionSyntax))) continue;
                if (SeparateInstances(expression, use, effect.Arguments, arguments, position, effect.Position) || effect.Operation is not AssignmentExpressionSyntax assignment ||
                    EvaluatedBeforeOperation(effect.Position, position)) continue;
                var orderedScope = FunctionScope(top) == scope && !jumps &&
                    !top.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(position[0].Span));
                if (orderedScope && ComparePosition(effect.Position, position) >= 0) continue;
                var assigned = new StoredElement(effect.Value!, effect.Arguments, top, effect.Position);
                if (!orderedScope || !SameInstance(expression, use, effect.Arguments, arguments, position, effect.Position)) { uncertain.Add(assigned); continue; }
                if (assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) && !HasBindingErrors(assignment) &&
                    effect.Definite && (OrderedExecution(top, position[0]) ||
                        top == position[0] && effect.Position.Count > 1)) sequential.Clear();
                sequential.Add(assigned);
            }
            return sequential.Concat(uncertain);
        }
        var resolvingReceivers = new HashSet<(ExpressionSyntax, string)>();
        HashSet<ExpressionSyntax> ReceiverRoots(ExpressionSyntax receiver, Bindings? arguments,
            IReadOnlyList<SyntaxNode>? position)
        {
            position ??= [receiver];
            var key = (receiver, string.Join('/', position.Select(PositionPart)));
            if (!resolvingReceivers.Add(key)) return [receiver];
            try
            {
                var roots = StoredExpressions(new(receiver, arguments, receiver, position), []).ToHashSet();
                return roots.Count == 0 ? [receiver] : roots;
            }
            finally { resolvingReceivers.Remove(key); }
        }
        bool SameInstance(ExpressionSyntax left, ExpressionSyntax right, Bindings? arguments = null,
            Bindings? leftArguments = null,
            IReadOnlyList<SyntaxNode>? leftPosition = null, IReadOnlyList<SyntaxNode>? rightPosition = null)
        {
            if (Symbol(left) is not IFieldSymbol { IsStatic: false } &&
                !(Symbol(left) is IPropertySymbol { IsStatic: false } property && AutoProperty(property))) return false;
            if (BoundReceiver(left, leftArguments) is not { } first || BoundReceiver(right, arguments) is not { } second) return false;
            var a = ReceiverRoots(first, leftArguments, leftPosition);
            var b = ReceiverRoots(second, arguments, rightPosition);
            return a.Count == 1 && b.Count == 1 && a.All(FreshStorage) && a.SetEquals(b);
        }
        bool SeparateInstances(ExpressionSyntax left, ExpressionSyntax right, Bindings? arguments = null,
            Bindings? leftArguments = null,
            IReadOnlyList<SyntaxNode>? leftPosition = null, IReadOnlyList<SyntaxNode>? rightPosition = null)
        {
            if (Symbol(left) is not IFieldSymbol { IsStatic: false } &&
                !(Symbol(left) is IPropertySymbol { IsStatic: false } property && AutoProperty(property))) return false;
            if (BoundReceiver(left, leftArguments) is not { } first || BoundReceiver(right, arguments) is not { } second) return false;
            var a = ReceiverRoots(first, leftArguments, leftPosition);
            var b = ReceiverRoots(second, arguments, rightPosition);
            // Only distinct allocations establish distinct objects. Unknown
            // receivers, shared aliases and helper parameters remain unresolved.
            return a.Count > 0 && b.Count > 0 && a.All(FreshStorage) && b.All(FreshStorage) && !a.Overlaps(b);
        }
        bool FreshStorage(ExpressionSyntax expression) => expression is BaseObjectCreationExpressionSyntax or ArrayCreationExpressionSyntax or ImplicitArrayCreationExpressionSyntax ||
            expression is InvocationExpressionSyntax call && SourceFunction(call) is { } function &&
            SingleReturn(function) is BaseObjectCreationExpressionSyntax or ArrayCreationExpressionSyntax or ImplicitArrayCreationExpressionSyntax;
        bool LocalObjectMember(ExpressionSyntax expression)
        {
            if (Symbol(expression) is not IFieldSymbol { IsStatic: false, RefKind: RefKind.None } &&
                !(Symbol(expression) is IPropertySymbol property && AutoProperty(property))) return false;
            if (ValueReceiver(expression) is not { } receiver || model.GetTypeInfo(receiver).Type?.IsReferenceType != true) return false;
            var roots = StorageRoots(receiver, []);
            return roots.Count > 0 && roots.All(root => !model.GetConversion(root).IsUserDefined && root is BaseObjectCreationExpressionSyntax creation &&
                (creation.ArgumentList?.Arguments.Count ?? 0) == 0 && (creation.Initializer == null || creation.Initializer.Expressions.All(entry =>
                    entry is AssignmentExpressionSyntax assignment && assignment.Right is not InitializerExpressionSyntax &&
                    (Symbol(assignment.Left) is IFieldSymbol { IsStatic: false, RefKind: RefKind.None } ||
                     Symbol(assignment.Left) is IPropertySymbol member && AutoProperty(member)))));
        }
        bool HasMemberValue(ExpressionSyntax expression) => LocalObjectMember(expression) ||
            Symbol(expression) is { } member && ValueReceiver(expression) is { } receiver &&
            RetrievedValues(receiver, new(SymbolEqualityComparer.Default)).Members?.ContainsKey(member) == true;
        ValueSources UseSources(ExpressionSyntax use)
        {
            var source = ResolveValues(use, new(SymbolEqualityComparer.Default));
            var current = Outer(use);
            // Consuming one field of a struct does not consume its siblings.
            // Whole-value calls and arguments enumerate all retained fields.
            while (current is ExpressionSyntax receiver)
            {
                if (current.Parent is CastExpressionSyntax cast && cast.Expression == current && BuiltInCast(cast))
                {
                    source = CopiedValue(source, model.GetTypeInfo(cast).Type);
                    current = Outer(cast);
                    continue;
                }
                if (current.Parent is BinaryExpressionSyntax asExpression && asExpression.IsKind(SyntaxKind.AsExpression) &&
                    asExpression.Left == current && !HasBindingErrors(asExpression))
                {
                    source = CopiedValue(source, model.GetTypeInfo(asExpression).Type);
                    current = Outer(asExpression);
                    continue;
                }
                if (current.Parent is not MemberAccessExpressionSyntax member || member.Expression != current || Mutation(member) != null) break;
                var symbol = Symbol(member);
                var defensive = symbol is IFieldSymbol { IsReadOnly: true, IsStatic: false } || symbol is IPropertySymbol auto && AutoProperty(auto);
                if (model.GetTypeInfo(receiver).Type?.IsValueType != true && !defensive) break;
                if (symbol is not IFieldSymbol { IsStatic: false } && !(symbol is IPropertySymbol property && AutoProperty(property))) break;
                source = source.Member(Symbol(member)!);
                var type = model.GetTypeInfo(member).Type;
                if (type?.IsValueType == true && !ScalarValue(type)) source = source with { CopyType = type };
                current = Outer(member);
            }
            return source;
        }
        var valueOrigins = new Dictionary<ExpressionSyntax, ValueSources>();
        var resolvingValues = new HashSet<ExpressionSyntax>();
        var resolvingFunctions = new HashSet<IMethodSymbol>(SymbolEqualityComparer.Default);
        ValueSources CallableSources(ExpressionSyntax expression, InvocationExpressionSyntax call, HashSet<ISymbol> targets, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (expression is AnonymousFunctionExpressionSyntax function && model.GetOperation(function) is IAnonymousFunctionOperation anonymous)
                return FunctionResult(call, anonymous.Symbol, function, visiting);
            if (Symbol(expression) is IMethodSymbol { MethodKind: MethodKind.LocalFunction } method &&
                method.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } declaration)
                return FunctionResult(call, method, declaration, visiting);
            if (Symbol(expression) is IMethodSymbol { MethodKind: MethodKind.DelegateInvoke } && Receiver(expression) is { } receiver)
            {
                var source = CallableSources(receiver, call, targets, visiting);
                return expression is MemberBindingExpressionSyntax ? source.AsConditional() : source;
            }
            if (expression is CastExpressionSyntax cast && BuiltInCast(cast) && model.GetTypeInfo(cast).Type?.TypeKind == TypeKind.Delegate)
                return CallableSources(cast.Expression, call, targets, visiting);
            if (expression is BinaryExpressionSyntax asExpression && asExpression.IsKind(SyntaxKind.AsExpression) &&
                !HasBindingErrors(asExpression) && model.GetTypeInfo(asExpression).Type?.TypeKind == TypeKind.Delegate)
                return CallableSources(asExpression.Left, call, targets, visiting);
            if (expression is PostfixUnaryExpressionSyntax suppressed && suppressed.IsKind(SyntaxKind.SuppressNullableWarningExpression))
                return CallableSources(suppressed.Operand, call, targets, visiting);
            if (expression is AssignmentExpressionSyntax assignmentValue && assignmentValue.IsKind(SyntaxKind.SimpleAssignmentExpression) && !HasBindingErrors(assignmentValue))
                return CallableSources(assignmentValue.Right, call, targets, visiting);
            if (expression is BaseObjectCreationExpressionSyntax creation && model.GetTypeInfo(creation).Type?.TypeKind == TypeKind.Delegate &&
                creation.ArgumentList?.Arguments is { Count: 1 } arguments)
                return CallableSources(arguments[0].Expression, call, targets, visiting);
            ExpressionSyntax[]? choices = expression switch {
                ConditionalExpressionSyntax conditional => [conditional.WhenTrue, conditional.WhenFalse],
                BinaryExpressionSyntax coalescing when coalescing.IsKind(SyntaxKind.CoalesceExpression) => [coalescing.Left, coalescing.Right],
                SwitchExpressionSyntax selection => selection.Arms.Select(arm => arm.Expression).ToArray(),
                _ => null,
            };
            if (choices != null) return JoinSources(choices.Select(choice => CallableSources(choice, call,
                new(targets, SymbolEqualityComparer.Default), new(visiting, SymbolEqualityComparer.Default))));
            // Combining/removing delegates changes their invocation list. A
            // related operand is not proof of which callable returns the result.
            if (expression is BinaryExpressionSyntax combined &&
                (combined.IsKind(SyntaxKind.AddExpression) || combined.IsKind(SyntaxKind.SubtractExpression)) &&
                model.GetTypeInfo(combined).Type?.TypeKind == TypeKind.Delegate)
                return new[] { combined.Left, combined.Right }.Any(operand => CallableSources(operand, call,
                    new(targets, SymbolEqualityComparer.Default), new(visiting, SymbolEqualityComparer.Default)).Shared)
                    ? ValueSources.Unknown : ValueSources.Empty;
            if (expression is ElementAccessExpressionSyntax or ElementBindingExpressionSyntax && ValueReceiver(expression) is { } container)
            {
                if (Symbol(expression) is IPropertySymbol { GetMethod: { IsVirtual: false, IsAbstract: false, IsOverride: false } getter } &&
                    getter.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } getterDeclaration &&
                    SingleReturn(getterDeclaration) is { } returned && ClosedCallable(returned, []) is { } closed)
                    return CallableSources(closed, call, targets, visiting);
                return RelatedCallableStorage(container, call, new(targets, SymbolEqualityComparer.Default), visiting, ElementIndex(expression), expression)
                    ? ValueSources.Unknown : ValueSources.Empty;
            }
            if (Symbol(expression) is ILocalSymbol local)
            {
                if (!targets.Add(local)) return ValueSources.Empty;
                var alias = Alias(expression, new(SymbolEqualityComparer.Default));
                if (alias != null) return CallableSources(alias, call, targets, visiting);
                // Changed, ref/out, and unsupported delegate storage cannot retain
                // its original target. Keep related result uses without guessing
                // which function was invoked, including through delegate aliases.
                var candidates = StorageValues(expression, []);
                return candidates.Any(candidate => candidate.Arguments != null || RefCall(candidate.Value) != null
                    ? RelatedCallableStorage(candidate.Value, call, new(targets, SymbolEqualityComparer.Default), new(visiting, SymbolEqualityComparer.Default), initialArguments: candidate.Arguments)
                    : CallableSources(candidate.Value, call, new(targets, SymbolEqualityComparer.Default),
                        new(visiting, SymbolEqualityComparer.Default)).Shared) ? ValueSources.Unknown : ValueSources.Empty;
            }
            if (Symbol(expression) is { } stored && (stored is IFieldSymbol or IPropertySymbol) &&
                model.GetTypeInfo(expression).Type?.TypeKind == TypeKind.Delegate)
            {
                if (!targets.Add(stored)) return ValueSources.Empty;
                var candidates = MemberValues(expression).SelectMany(value => StoredElements(value, []));
                if (candidates.Any(candidate => candidate.Arguments != null
                    ? RelatedCallableStorage(candidate.Value, call, new(targets, SymbolEqualityComparer.Default), new(visiting, SymbolEqualityComparer.Default), initialArguments: candidate.Arguments)
                    : CallableSources(candidate.Value, call, new(targets, SymbolEqualityComparer.Default),
                        new(visiting, SymbolEqualityComparer.Default)).Shared)) return ValueSources.Unknown;
            }
            return RetrievedValues(expression, visiting).Shared ? ValueSources.Unknown : ValueSources.Empty;
        }
        ExpressionSyntax? ClosedCallable(ExpressionSyntax expression, HashSet<ISymbol> methods)
        {
            expression = Unwrap(expression);
            if (expression is AnonymousFunctionExpressionSyntax) return expression;
            // A closed, parameterless factory has no argument environment to
            // lose. Other getters still use the conservative storage analysis.
            if (expression is InvocationExpressionSyntax call && SourceFunction(call) is { } function &&
                Symbol(call) is IMethodSymbol { Parameters.Length: 0 } method && methods.Add(method) &&
                SingleReturn(function) is { } returned)
                return ClosedCallable(returned, methods);
            return null;
        }
        ConstantExpressionEvaluator.Constant? BoundScalar(ExpressionSyntax expression, Bindings? arguments = null,
            HashSet<(ExpressionSyntax, Bindings?)>? seen = null)
        {
            if (HasBindingErrors(expression)) return null;
            seen ??= [];
            if (!seen.Add((expression, arguments))) return null;
            try
            {
                return constants.Evaluate(expression, symbol => {
                    if (symbol is not ILocalSymbol and not IParameterSymbol ||
                        ((symbol is IParameterSymbol ? parameterUses : usesBySymbol).GetValueOrDefault(symbol) ?? []).Any(use => Replacement(use) != null)) return null;
                    if (arguments?.Scalars.TryGetValue(symbol, out var scalar) == true) return scalar;
                    var value = arguments?.ScopedValues.GetValueOrDefault(symbol);
                    if (value == null && arguments?.TryGetValue(symbol, out var supplied) == true) value = new(supplied, arguments);
                    if (value == null) return null;
                    var known = BoundScalar(value.Value, value.Arguments, seen);
                    var type = symbol is IParameterSymbol parameter ? parameter.Type : ((ILocalSymbol)symbol).Type;
                    return known == null ? null : constants.Convert(known, type, value.Value, constants.CheckedAt(value.Value));
                });
            }
            finally { seen.Remove((expression, arguments)); }
        }
        long? BoundNumber(ExpressionSyntax expression, Bindings? arguments = null) => BoundScalar(expression, arguments)?.Value switch {
            sbyte value => value, byte value => value, short value => value, ushort value => value,
            int value => value, uint value => value, long value => value, ulong value when value <= long.MaxValue => (long)value,
            char value => value, _ => null,
        };
        bool? BoundBoolean(ExpressionSyntax expression, Bindings arguments) => BoundScalar(expression, arguments)?.Value as bool?;
        LoopIteration? PlanIteration(StatementSyntax body, Bindings arguments)
        {
            var statements = new List<StatementSyntax>();
            var stopped = false;
            var breaks = false;
            bool Visit(StatementSyntax statement)
            {
                if (stopped) return true;
                switch (statement)
                {
                    case BlockSyntax block: return block.Statements.All(Visit);
                    case CheckedStatementSyntax checkedBlock: return Visit(checkedBlock.Block);
                    case IfStatementSyntax branch:
                        if (BoundBoolean(branch.Condition, arguments) is not { } choice) return false;
                        return choice ? Visit(branch.Statement) : branch.Else == null || Visit(branch.Else.Statement);
                    case BreakStatementSyntax: stopped = true; breaks = true; return true;
                    case ContinueStatementSyntax: stopped = true; return true;
                    case EmptyStatementSyntax or LocalFunctionStatementSyntax: return true;
                    case ExpressionStatementSyntax or LocalDeclarationStatementSyntax: statements.Add(statement); return true;
                    default: return false;
                }
            }
            return Visit(body) ? new(statements, breaks, arguments) : null;
        }
        long? ElementIndex(ExpressionSyntax expression, Bindings? bindings = null)
        {
            var arguments = expression switch {
                ElementAccessExpressionSyntax element => element.ArgumentList.Arguments,
                ElementBindingExpressionSyntax element => element.ArgumentList.Arguments,
                _ => default,
            };
            if (arguments.Count != 1) return null;
            return BoundNumber(arguments[0].Expression, bindings);
        }
        CSharpSyntaxNode? FunctionBody(SyntaxNode function) => function switch {
            AnonymousFunctionExpressionSyntax lambda => lambda.Body,
            LocalFunctionStatementSyntax local => (CSharpSyntaxNode?)local.ExpressionBody?.Expression ?? local.Body,
            MethodDeclarationSyntax method => (CSharpSyntaxNode?)method.ExpressionBody?.Expression ?? method.Body,
            AccessorDeclarationSyntax accessor => (CSharpSyntaxNode?)accessor.ExpressionBody?.Expression ?? accessor.Body,
            IndexerDeclarationSyntax indexer => indexer.ExpressionBody?.Expression,
            PropertyDeclarationSyntax property => property.ExpressionBody?.Expression,
            _ => null,
        };
        ExpressionSyntax? SingleReturn(SyntaxNode function) => FunctionBody(function) switch {
            ExpressionSyntax expression => expression,
            BlockSyntax { Statements.Count: 1 } block when block.Statements[0] is ReturnStatementSyntax returned => returned.Expression,
            _ => null,
        };
        SyntaxNode? SourceFunction(InvocationExpressionSyntax invocation) => !HasBindingErrors(invocation) &&
            Symbol(invocation) is IMethodSymbol { IsVirtual: false, IsAbstract: false, IsOverride: false, IsAsync: false } method
                ? method.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() : null;
        bool IteratorFunction(SyntaxNode function) => function.DescendantNodes().OfType<YieldStatementSyntax>()
            .Any(statement => FunctionScope(statement) == function);
        bool ZeroTake(InvocationExpressionSyntax call) => Symbol(call) is IMethodSymbol { Name: "Take" } &&
            model.GetOperation(call) is IInvocationOperation take &&
            take.Arguments.FirstOrDefault(argument => argument.Parameter?.Name == "count")?.Value.Syntax is ExpressionSyntax count &&
            BoundNumber(count) is <= 0;
        bool EmptySequence(ExpressionSyntax expression, HashSet<SyntaxNode>? seen = null)
        {
            expression = Unwrap(expression);
            seen ??= [];
            if (!seen.Add(expression)) return false;
            if (expression is InvocationExpressionSyntax call)
            {
                if (LinqEnumeration(call) is { Lazy: true } query)
                {
                    if (ZeroTake(call)) return true;
                    // These operators cannot introduce an element into an
                    // empty input. Other operators may, e.g. DefaultIfEmpty.
                    return Symbol(call) is IMethodSymbol { Name: "Select" or "Where" or "AsEnumerable" or "Take" or "Skip" or "Reverse" or "Distinct" } &&
                        EmptySequence(query.Source, seen);
                }
                if (SourceFunction(call) is { } function && IteratorFunction(function))
                    return !function.DescendantNodes().OfType<YieldStatementSyntax>().Any(statement =>
                        FunctionScope(statement) == function && statement.IsKind(SyntaxKind.YieldReturnStatement));
            }
            if (Symbol(expression) is ILocalSymbol local && !replacedSymbols.Contains(local) &&
                local.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is VariableDeclaratorSyntax { Initializer.Value: { } initial })
                return EmptySequence(initial, seen);
            return false;
        }
        bool EnumeratorMember(InvocationExpressionSyntax call, string name) => !HasBindingErrors(call) &&
            Symbol(call) is IMethodSymbol { DeclaringSyntaxReferences.Length: 0 } method && method.Name == name &&
            method.ContainingType.OriginalDefinition.ToDisplayString() is "System.Collections.IEnumerator" or
                "System.Collections.Generic.IEnumerator<T>" or "System.Collections.IEnumerable" or "System.Collections.Generic.IEnumerable<T>";
        bool DeferredEscapes(ExpressionSyntax expression, HashSet<ISymbol> seen) => DeferredUsage(expression, seen).HasFlag(CallableUse.Escaped);
        CallableUse DeferredUsage(ExpressionSyntax expression, HashSet<ISymbol> seen)
        {
            var outer = Outer(expression);
            if (outer.Parent is CastExpressionSyntax cast && BuiltInCast(cast)) return DeferredUsage(cast, seen);
            if (outer.Parent is ExpressionStatementSyntax) return CallableUse.None;
            if (outer.Parent is CommonForEachStatementSyntax) return CallableUse.Invoked;
            if (outer.Parent is MemberAccessExpressionSyntax member && Outer(member).Parent is InvocationExpressionSyntax call)
            {
                if (Symbol(call) is IMethodSymbol { Name: "ToString" or "GetHashCode" or "GetType", Parameters.Length: 0, DeclaringSyntaxReferences.Length: 0 } observation &&
                    observation.ContainingType.SpecialType == SpecialType.System_Object) return CallableUse.None;
                if (EnumeratorMember(call, "MoveNext") || DisposeCall(call)) return CallableUse.Invoked;
                if (EnumeratorMember(call, "GetEnumerator")) return DeferredUsage(call, seen);
                if (LinqEnumeration(call) is { } query) return query.Lazy ? ZeroTake(call) ? CallableUse.None : DeferredUsage(call, seen) : CallableUse.Invoked;
            }
            if (outer.Parent is ArgumentSyntax { Parent.Parent: InvocationExpressionSyntax receiving } && LinqEnumeration(receiving) is { } enumeration)
                return enumeration.Lazy ? ZeroTake(receiving) ? CallableUse.None : DeferredUsage(receiving, seen) : CallableUse.Invoked;
            if (outer.Parent is ArgumentSyntax { Parent.Parent: InvocationExpressionSyntax comparison } &&
                Symbol(comparison) is IMethodSymbol { Name: "ReferenceEquals", DeclaringSyntaxReferences.Length: 0 } reference &&
                reference.ContainingType.SpecialType == SpecialType.System_Object) return CallableUse.None;
            if (outer.Parent is EqualsValueClauseSyntax { Parent: VariableDeclaratorSyntax variable } && model.GetDeclaredSymbol(variable) is ILocalSymbol local)
            {
                if (!seen.Add(local)) return CallableUse.None;
                return (usesBySymbol.GetValueOrDefault(local) ?? []).Where(use => Replacement(use) == null)
                    .Aggregate(CallableUse.None, (usage, use) => usage | DeferredUsage(use, new(seen, SymbolEqualityComparer.Default)));
            }
            return CallableUse.Escaped;
        }
        (ExpressionSyntax Source, bool Lazy, bool All, bool OneToOne, bool ExhaustsSource)? LinqEnumeration(InvocationExpressionSyntax call)
        {
            if (HasBindingErrors(call) || Symbol(call) is not IMethodSymbol method || method.DeclaringSyntaxReferences.Length != 0 ||
                method.ContainingType.ToDisplayString() != "System.Linq.Enumerable" || model.GetOperation(call) is not IInvocationOperation operation) return null;
            var input = operation.Arguments.FirstOrDefault(argument => argument.Parameter?.Name == "source")?.Value.Syntax as ExpressionSyntax;
            input ??= method.ReducedFrom != null ? Receiver(call.Expression) : null;
            if (input == null) return null;
            return method.Name switch {
                "Where" or "Select" or "AsEnumerable" => (input, true, false, method.Name != "Where", true),
                "Skip" or "SkipWhile" or "OrderBy" or "OrderByDescending" or "Reverse" or "Distinct" or "GroupBy"
                    => (input, true, false, false, true),
                "Count" or "LongCount" or "ToList" or "ToArray" or "Last" or "LastOrDefault" or "Sum" or "Average" or
                    "Min" or "Max" or "Aggregate" or "ToDictionary" or "ToLookup" or "ToHashSet" => (input, false, true, true, true),
                "Any" or "First" or "FirstOrDefault" when operation.Arguments.All(argument => argument.Parameter?.Name is "source" or "defaultValue")
                    => (input, false, false, true, true),
                _ when method.ReturnType.OriginalDefinition.SpecialType == SpecialType.System_Collections_Generic_IEnumerable_T ||
                    method.ReturnType.OriginalDefinition is { MetadataName: "IOrderedEnumerable`1" } ordered && ordered.ContainingNamespace.ToDisplayString() == "System.Linq"
                    => (input, true, false, false, false),
                _ => null,
            };
        }
        IReadOnlyList<SyntaxNode>? DeferredConsumers(ExpressionSyntax expression, HashSet<ISymbol>? seen = null)
        {
            var outer = Outer(expression);
            if (outer.Parent is CommonForEachStatementSyntax loop && loop.Expression == outer) return [loop];
            if (outer.Parent is ArgumentSyntax { Parent.Parent: InvocationExpressionSyntax call } && LinqEnumeration(call) is { } query)
                return query.Lazy ? DeferredConsumers(call, seen) : [call];
            if (outer.Parent is MemberAccessExpressionSyntax member && member.Expression == outer && member.Parent is InvocationExpressionSyntax extension &&
                LinqEnumeration(extension) is { } reduced) return reduced.Lazy ? DeferredConsumers(extension, seen) : [extension];
            if (outer.Parent is CastExpressionSyntax cast && BuiltInCast(cast)) return DeferredConsumers(cast, seen);
            if (outer.Parent is EqualsValueClauseSyntax { Parent: VariableDeclaratorSyntax declaration } && model.GetDeclaredSymbol(declaration) is ILocalSymbol local)
            {
                seen ??= new(SymbolEqualityComparer.Default);
                if (!seen.Add(local) || replacedSymbols.Contains(local)) return null;
                var consumers = new List<SyntaxNode>();
                foreach (var use in usesBySymbol.GetValueOrDefault(local) ?? [])
                {
                    if (DeferredConsumers(use, new(seen, SymbolEqualityComparer.Default)) is not { } sites) return null;
                    consumers.AddRange(sites);
                }
                return consumers.Distinct().ToArray();
            }
            return null;
        }
        IEnumerable<IteratorSource> IteratorSources(
            ExpressionSyntax expression, Bindings? arguments, IReadOnlyList<SyntaxNode>? position,
            HashSet<(ExpressionSyntax, string)>? seen = null)
        {
            if (ScalarValue(model.GetTypeInfo(expression).Type)) yield break;
            var key = (expression, BindingKey(arguments));
            if (!resolvingIterators.Add(key)) yield break;
            try
            {
                foreach (var source in IteratorInputs(expression, arguments, position, seen)) yield return source;
            }
            finally { resolvingIterators.Remove(key); }
        }
        IEnumerable<IteratorSource> IteratorInputs(
            ExpressionSyntax expression, Bindings? arguments, IReadOnlyList<SyntaxNode>? position,
            HashSet<(ExpressionSyntax, string)>? seen)
        {
            seen ??= [];
            foreach (var stored in StoredElements(new(expression, arguments, expression, position ?? [expression]), []))
            {
                if (stored.Value is not InvocationExpressionSyntax call || !seen.Add((call, BindingKey(stored.Arguments)))) continue;
                if (EnumeratorMember(call, "GetEnumerator") && Receiver(call.Expression) is { } enumerable)
                {
                    foreach (var source in IteratorSources(enumerable, stored.Arguments, stored.Position, new(seen)))
                        yield return source with { Cursor = call };
                    continue;
                }
                if (LinqEnumeration(call) is { Lazy: true } query)
                {
                    long? limit = null;
                    if (Symbol(call) is IMethodSymbol { Name: "Take" } && model.GetOperation(call) is IInvocationOperation take &&
                        take.Arguments.FirstOrDefault(argument => argument.Parameter?.Name == "count")?.Value.Syntax is ExpressionSyntax count)
                        limit = BoundNumber(count, stored.Arguments);
                    if (limit is <= 0) continue;
                    foreach (var source in IteratorSources(query.Source, stored.Arguments, stored.Position, new(seen)))
                        yield return source with { Cursor = call, OneToOne = source.OneToOne && (query.OneToOne || limit != null),
                            ExhaustsSource = source.ExhaustsSource && query.ExhaustsSource,
                            Limit = source.OneToOne && limit != null ? Math.Min(source.Limit ?? long.MaxValue, limit.Value) : query.OneToOne ? source.Limit : null,
                            Selectors = Symbol(call) is IMethodSymbol { Name: "Select" } ? [..source.Selectors ?? [], new(call, stored.Arguments)] : source.Selectors };
                    continue;
                }
                foreach (var (function, _, bindings, _) in SourceCalls(call, stored.Arguments, stored.Position))
                {
                    if (IteratorFunction(function)) { yield return new(call, call, function, bindings); continue; }
                    var returns = FunctionBody(function) is ExpressionSyntax body ? new[] { body } :
                        function.DescendantNodes().OfType<ReturnStatementSyntax>().Where(result => FunctionScope(result) == function)
                            .Select(result => result.Expression).OfType<ExpressionSyntax>();
                    foreach (var returned in returns)
                        foreach (var source in IteratorSources(returned, bindings, stored.Position, new(seen)))
                            // A factory creates a new iterator for each call.
                            // Forwarding an existing iterator keeps its identity.
                            yield return function.Span.Contains(source.Creation.Span)
                                ? source with { Creation = call, Cursor = call } : source;
                }
            }
        }
        IterationValue? IteratorValue(IteratorSource source, YieldStatementSyntax suspension, int index, IReadOnlyList<SyntaxNode> position)
        {
            if (suspension.Expression is not { } expression) return null;
            var value = new ProjectedValue(expression, source.Arguments);
            var scalar = BoundScalar(expression, source.Arguments);
            if (scalar != null) scalar = constants.Convert(scalar, model.GetTypeInfo(expression).ConvertedType, expression, constants.CheckedAt(expression));
            var executions = new List<ProjectionExecution>();
            foreach (var stage in source.Selectors ?? [])
            {
                if (stage.Value is not InvocationExpressionSyntax call || model.GetOperation(call) is not IInvocationOperation invocation ||
                    invocation.Arguments.FirstOrDefault(argument => argument.Parameter?.Name == "selector")?.Value.Syntax is not ExpressionSyntax selector) return null;
                var candidates = StoredElements(new(selector, stage.Arguments, call, position), []).ToArray();
                if (candidates.Length != 1) return null;
                var candidate = candidates[0];
                var method = Symbol(candidate.Value) as IMethodSymbol;
                var declaration = method?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
                if (candidate.Value is AnonymousFunctionExpressionSyntax lambda && model.GetOperation(lambda) is IAnonymousFunctionOperation anonymous)
                { method = anonymous.Symbol; declaration = lambda; }
                if (method == null || declaration == null || method.IsVirtual || method.IsAbstract || method.IsOverride || method.IsAsync ||
                    method.Parameters.Length is < 1 or > 2) return null;
                var body = FunctionBody(declaration);
                var returned = body as ExpressionSyntax;
                if (body is BlockSyntax block && block.Statements.LastOrDefault() is ReturnStatementSyntax result &&
                    block.Statements.SkipLast(1).All(statement => statement is ExpressionStatementSyntax or LocalDeclarationStatementSyntax or EmptyStatementSyntax)) returned = result.Expression;
                if (returned == null) return null;
                var environment = candidate.Arguments ?? stage.Arguments;
                var bindings = environment == null ? new Bindings(SymbolEqualityComparer.Default) : new(environment, SymbolEqualityComparer.Default);
                var parameter = method.Parameters[0].OriginalDefinition;
                bindings.Bind(parameter, value, scalar == null ? null : constants.Convert(scalar, method.Parameters[0].Type, returned, constants.CheckedAt(returned)));
                if (method.Parameters.Length == 2)
                    bindings.Bind(method.Parameters[1].OriginalDefinition, value, new(index, compilation.GetSpecialType(SpecialType.System_Int32)));
                if (!method.IsStatic && method.MethodKind != MethodKind.LocalFunction && BoundReceiver(candidate.Value, environment) is { } receiver)
                    bindings[method.OriginalDefinition] = receiver;
                executions.Add(new(declaration, bindings));
                value = new(returned, bindings);
                scalar = BoundScalar(returned, bindings);
                if (scalar != null) scalar = constants.Convert(scalar, model.GetTypeInfo(returned).ConvertedType, returned, constants.CheckedAt(returned));
            }
            return new(value, scalar, executions);
        }
        IEnumerable<(SyntaxNode Declaration, IEnumerable<SyntaxNode> Operations, Bindings Arguments, bool Definite, SyntaxNode? Phase)> ExecutedBodies(
            SyntaxNode node, Bindings? arguments, IReadOnlyList<SyntaxNode>? position)
        {
            if (node is InvocationExpressionSyntax direct)
                foreach (var (declaration, _, bindings, established) in SourceCalls(direct, arguments, position))
                    if (!IteratorFunction(declaration))
                        yield return (declaration, declaration.DescendantNodes().Where(operation => FunctionScope(operation) == declaration), bindings, established, null);
            ExpressionSyntax? enumerable = node switch {
                CommonForEachStatementSyntax each => each.Expression,
                WhileStatementSyntax { Statement: BlockSyntax { Statements.Count: 0 } } loop when Unwrap(loop.Condition) is InvocationExpressionSyntax call &&
                    EnumeratorMember(call, "MoveNext") => Receiver(call.Expression),
                InvocationExpressionSyntax call when EnumeratorMember(call, "MoveNext") || DisposeCall(call) => Receiver(call.Expression),
                InvocationExpressionSyntax call when LinqEnumeration(call) is { Lazy: false } query => query.Source,
                _ => null,
            };
            if (enumerable == null)
            {
                // An external consumer can enumerate an argument even when its
                // implementation is unavailable. Bind that iterator's actual
                // arguments at this use, without asserting any execution phase.
                if (node is InvocationExpressionSyntax opaque && SourceFunction(opaque) == null && LinqEnumeration(opaque) == null &&
                    !(Symbol(opaque) is IMethodSymbol { Name: "ReferenceEquals", DeclaringSyntaxReferences.Length: 0 } observation &&
                        observation.ContainingType.SpecialType == SpecialType.System_Object) &&
                    !SourceCalls(opaque, arguments, position).Any())
                    foreach (var argument in opaque.ArgumentList.Arguments)
                        foreach (var source in IteratorSources(argument.Expression, arguments, position))
                            yield return (source.Declaration, source.Declaration.DescendantNodes().Where(operation => FunctionScope(operation) == source.Declaration),
                                source.Arguments, false, null);
                yield break;
            }
            position ??= [node];
            var sources = IteratorSources(enumerable, arguments, position).Distinct().ToArray();
            foreach (var source in sources)
            {
                var function = source.Declaration;
                var all = function.DescendantNodes().Where(operation => FunctionScope(operation) == function).ToArray();
                var yields = all.OfType<YieldStatementSyntax>().OrderBy(statement => statement.SpanStart).ToArray();
                if (Array.FindIndex(yields, statement => statement.IsKind(SyntaxKind.YieldBreakStatement)) is >= 0 and var stopAt)
                    yields = yields.Take(stopAt + 1).ToArray();
                var returnedYields = yields.Where(statement => statement.IsKind(SyntaxKind.YieldReturnStatement)).ToArray();
                var linear = all.OfType<StatementSyntax>().All(statement => statement is BlockSyntax or CheckedStatementSyntax or ExpressionStatementSyntax or
                    LocalDeclarationStatementSyntax or YieldStatementSyntax or LocalFunctionStatementSyntax or TryStatementSyntax { Catches.Count: 0 });
                var precise = linear && sources.Length == 1 && (source.ExhaustsSource || source.Limit != null);
                int? segment = null;
                var terminated = false;
                if (node is CommonForEachStatementSyntax each)
                {
                    var exits = each.Statement.DescendantNodesAndSelf().Where(child => child is BreakStatementSyntax or ReturnStatementSyntax or GotoStatementSyntax).ToArray();
                    if (exits.Length == 1 && exits[0] is BreakStatementSyntax &&
                        (exits[0].Parent == each || exits[0].Parent == each.Statement)) segment = 0;
                    else if (exits.Length > 0) precise = false;
                }
                else if (node is InvocationExpressionSyntax terminal && LinqEnumeration(terminal) is { Lazy: false } query)
                    segment = query.All ? null : 0;
                else
                {
                    segment = 0;
                    if (position.Any(at => at.Ancestors().Any(IsLoop))) { segment = null; precise = false; }
                    foreach (var earlier in nodes.OfType<InvocationExpressionSyntax>().Where(call => call.SpanStart <= position[0].SpanStart &&
                        FunctionScope(call) == FunctionScope(position[0])).SelectMany(call => SynchronousCalls(call, null, [call], [])))
                    {
                        if (ComparePosition(earlier.Position, position) >= 0 || !(EnumeratorMember(earlier.Call, "MoveNext") || DisposeCall(earlier.Call)) ||
                            Receiver(earlier.Call.Expression) is not { } receiver) continue;
                        var previous = IteratorSources(receiver, earlier.Arguments, earlier.Position).ToArray();
                        if (!previous.Any(input => input.Cursor == source.Cursor && input.Creation == source.Creation)) continue;
                        if (previous.Length != 1 || !earlier.Definite ||
                            !(earlier.Position[0] == position[0] || OrderedExecution(earlier.Position[0], position[0]))) { segment = null; precise = false; }
                        else if (DisposeCall(earlier.Call)) terminated = true;
                        else if (segment != null) segment++;
                    }
                }
                if (!source.OneToOne && segment != null) { segment = null; precise = false; }
                // A finite, straight-line iterator alternates a MoveNext segment
                // with the foreach body. Preserve that order, including the last
                // MoveNext and the finally blocks run by an immediate break.
                var iterations = new Dictionary<YieldStatementSyntax, LoopIteration>();
                var terminalProjection = node is InvocationExpressionSyntax terminalCall && LinqEnumeration(terminalCall) is { Lazy: false } &&
                    source.Selectors?.Count > 0;
                var selectorInvoked = node is CommonForEachStatementSyntax || node is InvocationExpressionSyntax consumerCall &&
                    Symbol(consumerCall) is IMethodSymbol { Name: "First" or "FirstOrDefault" or "Last" or "LastOrDefault" or "ToArray" or "ToList" };
                var planned = linear && sources.Length == 1 && source.OneToOne && (source.ExhaustsSource || source.Limit != null) &&
                    (node is CommonForEachStatementSyntax || terminalProjection);
                if (planned)
                    foreach (var suspension in yields)
                    {
                        if (suspension.IsKind(SyntaxKind.YieldBreakStatement)) break;
                        var bindings = new Bindings(source.Arguments, SymbolEqualityComparer.Default);
                        bindings.Merge(arguments);
                        var projected = IteratorValue(source, suspension, iterations.Count, position);
                        if (projected == null) { planned = false; break; }
                        if (node is ForEachStatementSyntax eachVariable && model.GetDeclaredSymbol(eachVariable) is ILocalSymbol variable)
                        {
                            var conversion = model.GetForEachStatementInfo(eachVariable);
                            if (conversion.ElementConversion.IsUserDefined || conversion.CurrentConversion.IsUserDefined) { planned = false; break; }
                            var scalar = projected.Scalar == null ? null : constants.Convert(projected.Scalar, variable.Type,
                                eachVariable.Expression, constants.CheckedAt(eachVariable));
                            bindings.Bind(variable, projected.Value, scalar);
                        }
                        var iteration = node is CommonForEachStatementSyntax plannedLoop ? PlanIteration(plannedLoop.Statement, bindings) :
                            new LoopIteration([], segment == iterations.Count, bindings);
                        if (iteration == null) { planned = false; break; }
                        iterations[suspension] = iteration with { Projections = projected.Projections };
                        if (iteration.Break || source.Limit == iterations.Count) break;
                    }
                if (planned)
                {
                    var loop = node;
                    plannedExecutions.Add(loop);
                    if (loop is CommonForEachStatementSyntax eachLoop) expandedRegions[eachLoop.Statement] = loop;
                    // Replay inline selector bodies only at their invocation
                    // phase. Creating the delegate does not run its body.
                    // The collection expression itself still evaluates normally.
                    foreach (var projection in iterations.Values.SelectMany(iteration => iteration.Projections ?? []))
                        foreach (var stage in source.Selectors ?? [])
                            if (stage.Value.Span.Contains(projection.Declaration.Span) && DeferredConsumers(stage.Value) is { Count: > 0 } consumers)
                                projectedRegions[projection.Declaration] = consumers;
                    var start = function.SpanStart;
                    var phase = 0;
                    var yielded = 0;
                    var ended = false;
                    foreach (var suspension in yields)
                    {
                        yield return (function, all.Where(operation => operation.SpanStart >= start && operation.Span.End <= suspension.Span.End),
                            source.Arguments, true, ExecutionPhase(loop, phase++));
                        if (suspension.IsKind(SyntaxKind.YieldBreakStatement))
                        {
                            yield return (function, FinallyOperations(suspension), source.Arguments, true, ExecutionPhase(loop, phase++));
                            ended = true;
                            break;
                        }
                        var iteration = iterations[suspension];
                        foreach (var projection in iteration.Projections ?? [])
                            yield return (projection.Declaration, projection.Declaration.DescendantNodes().Where(operation => FunctionScope(operation) == projection.Declaration),
                                projection.Arguments, selectorInvoked, ExecutionPhase(loop, phase++));
                        foreach (var statement in iteration.Statements)
                            yield return (statement, statement.DescendantNodesAndSelf().Where(operation => FunctionScope(operation) == FunctionScope(loop)),
                                iteration.Arguments, true, ExecutionPhase(loop, phase++));
                        if (iteration.Break || source.Limit == ++yielded)
                        {
                            yield return (function, FinallyOperations(suspension), source.Arguments, true, ExecutionPhase(loop, phase++));
                            ended = true;
                            break;
                        }
                        start = suspension.Span.End;
                    }
                    if (!ended)
                        yield return (function, all.Where(operation => operation.SpanStart >= start), source.Arguments, true, ExecutionPhase(loop, phase));
                    continue;
                }
                IEnumerable<SyntaxNode> operations = all;
                if (linear && yields.FirstOrDefault(statement => statement.IsKind(SyntaxKind.YieldBreakStatement)) is { } stop)
                    operations = all.Where(operation => operation.SpanStart < stop.Span.End).Concat(FinallyOperations(stop)).Distinct();
                if (linear && segment != null)
                {
                    var start = segment == 0 ? function.SpanStart : segment <= yields.Length && yields[segment.Value - 1].IsKind(SyntaxKind.YieldReturnStatement)
                        ? yields[segment.Value - 1].Span.End : function.Span.End;
                    var end = node is WhileStatementSyntax ? function.Span.End : segment < yields.Length ? yields[segment.Value].Span.End : function.Span.End;
                    operations = all.Where(operation => operation.SpanStart >= start && operation.Span.End <= end);
                    if (node is WhileStatementSyntax && yields.FirstOrDefault(statement => statement.IsKind(SyntaxKind.YieldBreakStatement)) is { } last)
                        operations = operations.Where(operation => operation.SpanStart < last.Span.End).Concat(FinallyOperations(last)).Distinct();
                    if (node is CommonForEachStatementSyntax && segment < yields.Length ||
                        segment < yields.Length && yields[segment.Value].IsKind(SyntaxKind.YieldBreakStatement))
                        operations = operations.Concat(FinallyOperations(yields[segment.Value]));
                }
                if (linear && source.Limit is > 0 && source.Limit <= returnedYields.Length)
                {
                    var last = returnedYields[(int)source.Limit.Value - 1];
                    if (segment == null || node is WhileStatementSyntax)
                        operations = operations.Where(operation => operation.Span.End <= last.Span.End).Concat(FinallyOperations(last));
                    else if (segment >= source.Limit)
                        operations = segment == source.Limit ? FinallyOperations(last) : [];
                }
                if (linear && segment is >= 0 && segment < returnedYields.Length &&
                    node is InvocationExpressionSyntax consumer && LinqEnumeration(consumer) is { Lazy: false })
                    operations = operations.Concat(FinallyOperations(returnedYields[segment.Value]));
                if (node is InvocationExpressionSyntax dispose && DisposeCall(dispose))
                    operations = segment == null ? all.Where(operation => operation.Ancestors().OfType<FinallyClauseSyntax>().Any()) :
                        segment is > 0 && segment <= yields.Length && yields[segment.Value - 1].IsKind(SyntaxKind.YieldReturnStatement)
                            ? FinallyOperations(yields[segment.Value - 1]) : [];
                if (terminated) operations = [];
                if (node is WhileStatementSyntax expandedWhile && precise) expandedRegions[expandedWhile.Condition] = node;
                yield return (function, operations, source.Arguments, precise,
                    node is WhileStatementSyntax && precise ? ExecutionPhase(node, 0) : null);
            }
        }
        bool DisposeCall(InvocationExpressionSyntax call) => !HasBindingErrors(call) &&
            Symbol(call) is IMethodSymbol { Name: "Dispose", DeclaringSyntaxReferences.Length: 0 } method &&
            method.ContainingType.ToDisplayString() == "System.IDisposable";
        IEnumerable<SyntaxNode> FinallyOperations(YieldStatementSyntax suspension) => suspension.Ancestors().OfType<TryStatementSyntax>()
            .Where(region => region.Finally != null && region.Block.Span.Contains(suspension.Span))
            .SelectMany(region => region.Finally!.DescendantNodes());
        IEnumerable<(InvocationExpressionSyntax Call, Bindings? Arguments, IReadOnlyList<SyntaxNode> Position, bool Definite)> SynchronousCalls(
            InvocationExpressionSyntax call, Bindings? arguments, IReadOnlyList<SyntaxNode> position,
            HashSet<(SyntaxNode, string)> seen, bool definite = true)
        {
            yield return (call, arguments, position, definite);
            foreach (var (function, _, bindings, established) in SourceCalls(call, arguments, position))
            {
                if (IteratorFunction(function) || !seen.Add((function, BindingKey(bindings)))) continue;
                foreach (var child in function.DescendantNodes().OfType<InvocationExpressionSyntax>().Where(child => FunctionScope(child) == function))
                    foreach (var result in SynchronousCalls(child, bindings, [..position, child], new(seen), definite && established && AlwaysReached(function, child)))
                        yield return result;
            }
        }
        Bindings CallArguments(InvocationExpressionSyntax invocation, Bindings? outer = null)
        {
            var bindings = outer == null ? new Bindings(SymbolEqualityComparer.Default) : new(outer, SymbolEqualityComparer.Default);
            if (model.GetOperation(invocation) is IInvocationOperation operation)
            {
                foreach (var argument in operation.Arguments)
                    if (argument.Parameter != null && argument.Value.Syntax is ExpressionSyntax value)
                        bindings[argument.Parameter.OriginalDefinition] = value;
                if (!operation.TargetMethod.IsStatic && operation.TargetMethod.MethodKind != MethodKind.LocalFunction &&
                    BoundReceiver(invocation.Expression, outer) is { } receiver)
                    bindings[operation.TargetMethod.OriginalDefinition] = receiver;
            }
            return bindings;
        }
        bool StableCallableArray(ElementAccessExpressionSyntax element, SyntaxNode call,
            Bindings? arguments)
        {
            if (model.GetTypeInfo(element.Expression).Type is not IArrayTypeSymbol || ElementIndex(element, arguments) is not { } index) return false;
            var roots = StorageRoots(element.Expression, [], arguments);
            if (roots.Count != 1 || ArrayLength(roots.Single(), arguments) is not { } length || index < 0 || index >= length) return false;
            foreach (var node in nodes)
            {
                if (FunctionScope(node) == FunctionScope(call) && node.SpanStart > call.Span.End &&
                    !node.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(call.Span))) continue;
                var writes = ContainerWrites(node, arguments).Where(write => StorageRoots(write.Container, [], arguments).Overlaps(roots)).ToArray();
                if (writes.Length > 0 && !(node is AssignmentExpressionSyntax replacement && replacement.IsKind(SyntaxKind.SimpleAssignmentExpression) &&
                    !HasBindingErrors(replacement) && replacement.Span.End < call.SpanStart && FunctionScope(replacement) == FunctionScope(call) &&
                    replacement.Parent is ExpressionStatementSyntax { Parent: BlockSyntax block } && block.Span.Contains(call.Span) &&
                    !replacement.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(call.Span)) &&
                    !nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == FunctionScope(call)) &&
                    writes.All(write => write.Element is { } slot && ElementIndex(slot, arguments) is { } written && written >= 0 && written < length &&
                        StorageRoots(write.Container, [], arguments).SetEquals(roots)))) return false;
                if (node is not ExpressionSyntax use || model.GetTypeInfo(use).Type is not IArrayTypeSymbol ||
                    !StorageRoots(use, [], arguments).Overlaps(roots)) continue;
                var outer = Outer(use);
                if (outer.Parent is ArgumentSyntax or RefExpressionSyntax or ReturnStatementSyntax or ArrowExpressionClauseSyntax ||
                    outer.Parent is AssignmentExpressionSyntax assignment && assignment.Right == outer && Symbol(assignment.Left) is not ILocalSymbol)
                    return false;
            }
            return true;
        }
        var resolvingCalls = new HashSet<(InvocationExpressionSyntax, string)>();
        IEnumerable<(SyntaxNode Declaration, IMethodSymbol Method, Bindings Arguments, bool Definite)> SourceCalls(
            InvocationExpressionSyntax call, Bindings? outer, IReadOnlyList<SyntaxNode>? position = null)
        {
            if (SourceFunction(call) is { } direct && Symbol(call) is IMethodSymbol directMethod)
            {
                yield return (direct, directMethod, CallArguments(call, outer), true);
                yield break;
            }
            var key = (call, BindingKey(outer));
            if (HasBindingErrors(call) || Symbol(call) is not IMethodSymbol { MethodKind: MethodKind.DelegateInvoke } ||
                model.GetOperation(call) is not IInvocationOperation operation || !resolvingCalls.Add(key)) yield break;
            try
            {
                var target = call.Expression is MemberAccessExpressionSyntax or MemberBindingExpressionSyntax &&
                    Symbol(call.Expression) is IMethodSymbol { MethodKind: MethodKind.DelegateInvoke }
                    ? Receiver(call.Expression) : call.Expression;
                if (target == null) yield break;
                var candidates = new List<StoredElement>();
                var uncertainContainer = false;
                var expanded = new HashSet<(ExpressionSyntax, string)>();
                void Collect(StoredElement stored)
                {
                    if (!expanded.Add((stored.Value, BindingKey(stored.Arguments)))) return;
                    if (stored.Value is ElementAccessExpressionSyntax element)
                    {
                        var preciseList = false;
                        RelatedCallableStorage(element.Expression, call, new(SymbolEqualityComparer.Default), new(SymbolEqualityComparer.Default),
                            ElementIndex(element, stored.Arguments), element, Collect, stored.Arguments, stored.Position, () => preciseList = true);
                        uncertainContainer |= !(preciseList || StableCallableArray(element, call, stored.Arguments));
                    }
                    else if (stored.Value is InvocationExpressionSyntax factory)
                    {
                        // Invoking a returned delegate executes its closure body,
                        // not the factory again. Keep this factory's arguments.
                        foreach (var (helper, _, bindings, _) in SourceCalls(factory, stored.Arguments, stored.Position))
                        {
                            var returns = FunctionBody(helper) is ExpressionSyntax body ? new[] { body } :
                                helper.DescendantNodes().OfType<ReturnStatementSyntax>().Where(result => FunctionScope(result) == helper)
                                    .Select(result => result.Expression).OfType<ExpressionSyntax>();
                            foreach (var returned in returns)
                                foreach (var value in StoredElements(new(returned, bindings, stored.At, stored.Position), [])) Collect(value);
                        }
                    }
                    else candidates.Add(stored);
                }
                foreach (var stored in StoredElements(new(target, outer, target, position ?? [call]), [])) Collect(stored);
                foreach (var stored in candidates)
                {
                    var candidate = stored.Value;
                    var method = Symbol(candidate) as IMethodSymbol;
                    var declaration = method?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
                    if (candidate is AnonymousFunctionExpressionSyntax lambda && model.GetOperation(lambda) is IAnonymousFunctionOperation anonymous)
                    { method = anonymous.Symbol; declaration = lambda; }
                    if (method == null || declaration == null || method.IsVirtual || method.IsAbstract || method.IsOverride || method.IsAsync) continue;
                    var environment = stored.Arguments ?? outer;
                    var bindings = environment == null ? new Bindings(SymbolEqualityComparer.Default) : new(environment, SymbolEqualityComparer.Default);
                    foreach (var input in operation.Arguments)
                        if (input.Parameter != null && input.Parameter.Ordinal < method.Parameters.Length && input.Value.Syntax is ExpressionSyntax value)
                            bindings[method.Parameters[input.Parameter.Ordinal].OriginalDefinition] = value;
                    if (!method.IsStatic && method.MethodKind != MethodKind.LocalFunction && BoundReceiver(candidate, environment) is { } receiver)
                        bindings[method.OriginalDefinition] = receiver;
                    yield return (declaration, method, bindings, candidates.Count == 1 && !uncertainContainer);
                }
            }
            finally { resolvingCalls.Remove(key); }
        }
        var refOutcomes = new Dictionary<(InvocationExpressionSyntax, ExpressionSyntax), RefStorage>();
        RefStorage RefValues(InvocationExpressionSyntax call, ExpressionSyntax argument,
            Bindings? outer = null, HashSet<ISymbol>? active = null)
        {
            var cacheable = outer == null && active == null;
            if (cacheable && refOutcomes.TryGetValue((call, argument), out var cached)) return cached;
            var incoming = new RefStorage([], true);
            if (SourceFunction(call) is not { } helper || Symbol(call) is not IMethodSymbol method ||
                model.GetOperation(call) is not IInvocationOperation operation) return incoming;
            var parameter = operation.Arguments.FirstOrDefault(input => input.Parameter?.RefKind is RefKind.Ref or RefKind.Out &&
                input.Syntax.Span.Contains(argument.Span))?.Parameter?.OriginalDefinition;
            active ??= new(SymbolEqualityComparer.Default);
            method = method.OriginalDefinition;
            if (parameter == null || !active.Add(method)) return incoming;
            var bindings = CallArguments(call, outer);
            var exits = new List<RefStorage>();
            // A read can retain an alias of the parameter; verified scalar
            // metadata reads do not carry its contents. Forwarded ref arguments
            // use the called helper's own exit states.
            bool MetadataRead(ExpressionSyntax use) => Outer(use).Parent is MemberAccessExpressionSyntax member &&
                Symbol(member) is IPropertySymbol property && KnownPropertyRead(property, member) && ScalarValue(property.Type);
            var readsInput = helper.DescendantNodes().OfType<IdentifierNameSyntax>().Any(use =>
                SymbolEqualityComparer.Default.Equals(Symbol(use), parameter) &&
                !(Outer(use).Parent is AssignmentExpressionSyntax assignment && assignment.Left == Outer(use)) && !MetadataRead(use) &&
                !(Outer(use).Parent is ArgumentSyntax forwarded && forwarded.RefKindKeyword.Kind() is SyntaxKind.RefKeyword or SyntaxKind.OutKeyword));
            RefStorage Merge(IEnumerable<RefStorage> states) => new(states.SelectMany(state => state.Values).Distinct().ToList(), states.Any(state => state.RetainsInput));
            RefStorage Apply(SyntaxNode expression, RefStorage state, bool preserve = false)
            {
                foreach (var node in expression.DescendantNodesAndSelf().Where(node => FunctionScope(node) == helper &&
                    node is AssignmentExpressionSyntax or InvocationExpressionSyntax).OrderBy(node => node.Span.End))
                {
                    var conditional = preserve || node.Ancestors().TakeWhile(parent => parent != expression.Parent).Any(parent =>
                        parent is ConditionalExpressionSyntax or ConditionalAccessExpressionSyntax ||
                        parent is BinaryExpressionSyntax binary && binary.Kind() is SyntaxKind.LogicalAndExpression or SyntaxKind.LogicalOrExpression or SyntaxKind.CoalesceExpression);
                    if (node is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) &&
                        SymbolEqualityComparer.Default.Equals(Symbol(Unwrap(assignment.Left)), parameter))
                    {
                        var next = new RefStorage([new(assignment.Right, assignment, bindings)], false);
                        state = conditional || readsInput ? Merge([state, next]) : next;
                    }
                    else if (node is InvocationExpressionSyntax nested && model.GetOperation(nested) is IInvocationOperation invocation)
                    {
                        foreach (var forwarded in invocation.Arguments.Where(input => input.Parameter?.RefKind is RefKind.Ref or RefKind.Out &&
                            input.Value.Syntax is ExpressionSyntax value && SymbolEqualityComparer.Default.Equals(Symbol(Unwrap(value)), parameter)))
                        {
                            var next = RefValues(nested, (ExpressionSyntax)forwarded.Value.Syntax, bindings, active);
                            state = conditional || next.RetainsInput ? Merge([state, next with { RetainsInput = false }]) : next;
                        }
                    }
                }
                return state;
            }
            RefStorage? Walk(StatementSyntax statement, RefStorage state)
            {
                switch (statement)
                {
                    case BlockSyntax block:
                        RefStorage? current = state;
                        foreach (var child in block.Statements) { if (current == null) break; current = Walk(child, current); }
                        return current;
                    case IfStatementSyntax choice:
                        state = Apply(choice.Condition, state);
                        var yes = Walk(choice.Statement, state);
                        var no = choice.Else == null ? state : Walk(choice.Else.Statement, state);
                        return yes == null ? no : no == null ? yes : Merge([yes, no]);
                    case ReturnStatementSyntax returned:
                        exits.Add(returned.Expression == null ? state : Apply(returned.Expression, state));
                        return null;
                    case ThrowStatementSyntax thrown:
                        exits.Add(thrown.Expression == null ? state : Apply(thrown.Expression, state));
                        return null;
                    case ExpressionStatementSyntax expression:
                        return Apply(expression.Expression, state);
                    case LocalDeclarationStatementSyntax declaration:
                        return Apply(declaration, state);
                    case LocalFunctionStatementSyntax:
                        return state;
                    default:
                        // Loops, jumps and exception regions retain alternatives.
                        // An unmodelled exit must never make a later assignment
                        // look guaranteed to replace the incoming storage.
                        var possible = Apply(statement, state, true);
                        if (statement.DescendantNodesAndSelf().Any(node => FunctionScope(node) == helper &&
                            node is ReturnStatementSyntax or ThrowStatementSyntax or GotoStatementSyntax)) exits.Add(possible);
                        return possible;
                }
            }
            try
            {
                var continuing = FunctionBody(helper) switch {
                    BlockSyntax body => Walk(body, incoming),
                    ExpressionSyntax expression => Apply(expression, incoming),
                    _ => incoming,
                };
                if (continuing != null) exits.Add(continuing);
                var result = exits.Count == 0 ? incoming : Merge(exits);
                if (cacheable) refOutcomes[(call, argument)] = result;
                return result;
            }
            finally { active.Remove(method); }
        }
        InvocationExpressionSyntax? RefCall(ExpressionSyntax expression) => Outer(expression).Parent is ArgumentSyntax argument &&
            argument.RefKindKeyword.Kind() is SyntaxKind.RefKeyword or SyntaxKind.OutKeyword &&
            argument.Parent?.Parent is InvocationExpressionSyntax call ? call : null;
        // Resolve storage at each use, rather than treating every assignment to
        // an alias as a write to its former container. Candidate values retain
        // their bindings; source resolution must still establish their identity.
        HashSet<ExpressionSyntax> StorageRoots(ExpressionSyntax expression, HashSet<ExpressionSyntax> seen,
            Bindings? arguments = null, bool preserveMembers = false, IReadOnlyList<SyntaxNode>? position = null) =>
            StorageValues(expression, seen, arguments, preserveMembers, position).Select(value => value.Value).ToHashSet();
        List<ProjectedValue> StorageValues(ExpressionSyntax expression, HashSet<ExpressionSyntax> seen,
            Bindings? arguments = null, bool preserveMembers = false, IReadOnlyList<SyntaxNode>? position = null)
        {
            expression = Unwrap(expression);
            // User conversions can allocate different storage, including at a
            // helper's return or argument. Do not follow them as container aliases.
            if (model.GetConversion(expression).IsUserDefined) return [new(expression, arguments)];
            // Keep the ref argument as a call-site identity when its replacement
            // needs the helper's parameter environment. The contents are resolved
            // with that environment below, rather than losing captured readers.
            if (RefCall(expression) is { } refCall && RefValues(refCall, expression).Values.Count > 0) return [new(expression, arguments)];
            // Bind stable parameters before the syntax recursion guard. Two
            // nested calls to the same identity helper share its return syntax,
            // but each has a different argument environment.
            var parameters = new HashSet<(ISymbol, Bindings?)>();
            while (Symbol(expression) is { } parameter && (parameter is IParameterSymbol || arguments?.ScopedValues.ContainsKey(parameter) == true) && parameters.Add((parameter, arguments)) &&
                arguments?.TryGetValue(parameter, out var supplied) == true &&
                !((parameter is IParameterSymbol ? parameterUses : usesBySymbol).GetValueOrDefault(parameter) ?? []).Any(use => Replacement(use) != null))
            {
                var projected = arguments.ScopedValues.GetValueOrDefault(parameter);
                expression = Unwrap(supplied);
                if (projected != null) arguments = projected.Arguments;
                if (model.GetConversion(expression).IsUserDefined) return [new(expression, arguments)];
            }
            if (!seen.Add(expression)) return [];
            var symbol = Symbol(expression);
            if (expression is ThisExpressionSyntax or BaseExpressionSyntax && BoundReceiver(expression, arguments) is { } receiver)
                return StorageValues(receiver, seen, arguments, preserveMembers, position);
            if (expression is MemberAccessExpressionSyntax tupleMember && symbol != null && TupleOrdinal(symbol) is { } ordinal)
                return TupleProjection(tupleMember.Expression, [ordinal], [], arguments)
                    .SelectMany(value => StorageValues(value.Value, new(seen), value.Arguments, preserveMembers, position)).ToList();
            if (preserveMembers && symbol is IFieldSymbol or IPropertySymbol) return [new(expression, arguments)];
            if (expression is BaseObjectCreationExpressionSyntax { ArgumentList.Arguments.Count: 1 } delegateCreation &&
                model.GetTypeInfo(delegateCreation).Type?.TypeKind == TypeKind.Delegate && !HasBindingErrors(delegateCreation))
                return StorageValues(delegateCreation.ArgumentList.Arguments[0].Expression, seen, arguments, preserveMembers, position);
            if (expression is CastExpressionSyntax cast && BuiltInCast(cast)) return StorageValues(cast.Expression, seen, arguments, preserveMembers, position);
            if (expression is BinaryExpressionSyntax asExpression && asExpression.IsKind(SyntaxKind.AsExpression) && !HasBindingErrors(asExpression))
                return StorageValues(asExpression.Left, seen, arguments, preserveMembers, position);
            if (expression is AssignmentExpressionSyntax assigned && assigned.IsKind(SyntaxKind.SimpleAssignmentExpression))
                return StorageValues(assigned.Right, seen, arguments, preserveMembers, position);
            if (expression is PostfixUnaryExpressionSyntax suppressed && suppressed.IsKind(SyntaxKind.SuppressNullableWarningExpression))
                return StorageValues(suppressed.Operand, seen, arguments, preserveMembers, position);
            ExpressionSyntax[]? choices = expression switch {
                ConditionalExpressionSyntax choice => [choice.WhenTrue, choice.WhenFalse],
                BinaryExpressionSyntax coalesce when coalesce.IsKind(SyntaxKind.CoalesceExpression) => [coalesce.Left, coalesce.Right],
                SwitchExpressionSyntax selection => selection.Arms.Select(arm => arm.Expression).ToArray(),
                _ => null,
            };
            if (choices != null) return choices.SelectMany(choice => StorageValues(choice, seen, arguments, preserveMembers, position)).ToList();
            if (expression is InvocationExpressionSyntax invocation && SourceFunction(invocation) is { } function && SingleReturn(function) is { } returned)
            {
                // A returned argument/captured container retains its storage.
                // Allocations inside the helper belong to this invocation, so
                // separate calls must not become aliases of each other.
                var returnedRoots = StorageValues(returned, new(seen), CallArguments(invocation, arguments), preserveMembers, position);
                return returnedRoots.Select(value => function.Span.Contains(value.Value.Span) ? new ProjectedValue(expression, arguments) : value).ToList();
            }
            if (symbol is not ILocalSymbol and not IFieldSymbol and not IPropertySymbol and not IParameterSymbol) return [new(expression, arguments)];
            var candidates = symbol.DeclaringSyntaxReferences.Select(reference => reference.GetSyntax()).Select(declaration => declaration switch {
                VariableDeclaratorSyntax variable => variable.Initializer?.Value,
                PropertyDeclarationSyntax property => property.Initializer?.Value,
                _ => null,
            }).OfType<ExpressionSyntax>().Select(value => new ProjectedValue(value, arguments)).ToList();
            if (symbol is ILocalSymbol local && local.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is SingleVariableDesignationSyntax designation &&
                designation.Ancestors().OfType<AssignmentExpressionSyntax>().FirstOrDefault(assignment => assignment.Left.Span.Contains(designation.Span)) is { } deconstruction &&
                TuplePath(deconstruction.Left, designation) is { } path)
                candidates.AddRange(TupleProjection(deconstruction.Right, path, [], arguments));
            if (arguments?.TryGetValue(symbol, out var argument) == true) candidates.Add(new(argument, arguments));
            var writes = ((symbol is IParameterSymbol ? parameterUses : usesBySymbol).GetValueOrDefault(symbol) ?? []).Select(use => (Use: use, Write: Replacement(use)))
                .Where(item => item.Write != null).OrderBy(item => item.Write!.SpanStart).ToArray();
            // A closure captures a variable, not its value at declaration.
            // Resolve it at the bound invocation in its declaring scope.
            SyntaxNode at = expression;
            if (symbol is ILocalSymbol && symbol.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } declaration &&
                FunctionScope(declaration) is { } owner && owner != FunctionScope(expression) &&
                position?.LastOrDefault(node => FunctionScope(node) == owner) is { } invocationAt) at = invocationAt;
            var scope = FunctionScope(at);
            var nonSequential = writes.Any(item => FunctionScope(item.Use) != scope ||
                item.Use.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(at.Span))) ||
                nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == scope);
            foreach (var (use, write) in writes)
            {
                if (write!.Span.Contains(expression.Span)) continue;
                if (symbol is ILocalSymbol or IParameterSymbol && !nonSequential && write.SpanStart >= at.SpanStart) continue;
                var statement = write.Parent as ExpressionStatementSyntax;
                var ordered = symbol is ILocalSymbol or IParameterSymbol && !nonSequential &&
                    !HasBindingErrors(write) && statement?.Parent is BlockSyntax block && block.Span.Contains(at.Span);
                if (write is AssignmentExpressionSyntax assignment)
                {
                    if (ordered && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression)) candidates.Clear();
                    if (TuplePath(assignment.Left, use) is { } assignedPath) candidates.AddRange(TupleProjection(assignment.Right, assignedPath, [], arguments));
                    else candidates.Add(new(assignment.Right, arguments));
                }
                else if (write is InvocationExpressionSyntax replacement && RefValues(replacement, use) is { Values.Count: > 0 } replacementState)
                {
                    if (ordered && !replacementState.RetainsInput) candidates.Clear();
                    candidates.Add(new(use, arguments));
                }
            }
            return candidates.Count == 0 ? [new(expression, arguments)] : candidates.SelectMany(candidate => StorageValues(candidate.Value, new(seen), candidate.Arguments, preserveMembers, position)).ToList();
        }
        IEnumerable<ElementAccessExpressionSyntax> ElementTargets(ExpressionSyntax expression, HashSet<ISymbol> seen)
        {
            expression = Unwrap(expression);
            if (expression is ElementAccessExpressionSyntax element) { yield return element; yield break; }
            if (expression is RefExpressionSyntax reference)
            {
                foreach (var target in ElementTargets(reference.Expression, seen)) yield return target;
                yield break;
            }
            if (expression is ConditionalExpressionSyntax conditional)
            {
                // A conditional ref can select either storage location. Keep
                // both targets; neither branch alone proves an overwrite.
                foreach (var arm in new[] { conditional.WhenTrue, conditional.WhenFalse })
                    foreach (var target in ElementTargets(arm, new(seen, SymbolEqualityComparer.Default))) yield return target;
                yield break;
            }
            if (Symbol(expression) is not ILocalSymbol { RefKind: not RefKind.None } local || !seen.Add(local)) yield break;
            var values = local.DeclaringSyntaxReferences.Select(reference => reference.GetSyntax())
                .OfType<VariableDeclaratorSyntax>().Select(variable => variable.Initializer?.Value).OfType<RefExpressionSyntax>().ToList();
            var scope = FunctionScope(expression);
            foreach (var use in (usesBySymbol.GetValueOrDefault(local) ?? []).OrderBy(use => use.SpanStart))
            {
                if (Replacement(use) is not AssignmentExpressionSyntax { Right: RefExpressionSyntax next } assignment ||
                    assignment.Span.Contains(expression.Span)) continue;
                var sequential = FunctionScope(use) == scope && !nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == scope) &&
                    !use.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(expression.Span));
                if (sequential && assignment.SpanStart >= expression.SpanStart) continue;
                if (sequential && !HasBindingErrors(assignment) && assignment.Parent is ExpressionStatementSyntax { Parent: BlockSyntax block } &&
                    block.Span.Contains(expression.Span)) values.Clear();
                values.Add(next);
            }
            foreach (var value in values)
                foreach (var target in ElementTargets(value, new(seen, SymbolEqualityComparer.Default))) yield return target;
        }
        IEnumerable<(ExpressionSyntax Container, ExpressionSyntax Value, ElementAccessExpressionSyntax? Element, bool Definite, Bindings? Arguments)> ContainerWrites(
            SyntaxNode node, Bindings? bindings = null)
        {
            if (node is AssignmentExpressionSyntax assignment && assignment.Right is not RefExpressionSyntax)
            {
                IEnumerable<ExpressionSyntax> Leaves(ExpressionSyntax target) => Unwrap(target) is TupleExpressionSyntax tuple
                    ? tuple.Arguments.SelectMany(argument => Leaves(argument.Expression)) : [target];
                foreach (var target in Leaves(assignment.Left))
                {
                    var values = TuplePath(assignment.Left, target) is { } path ? TupleProjection(assignment.Right, path, [], bindings) : [];
                    // Each possible tuple contributes only the selected sibling.
                    // Multiple alternatives do not establish one replacement.
                    if (values.Count == 0) continue;
                    var elements = ElementTargets(target, new(SymbolEqualityComparer.Default)).Distinct().ToArray();
                    // Separate syntax nodes can identify the same physical slot.
                    // Only equal constant indices on one known container prove it.
                    var sameSlot = elements.Length > 0 && ElementIndex(elements[0], bindings) is { } firstIndex &&
                        StorageRoots(elements[0].Expression, [], bindings) is { Count: 1 } firstRoots &&
                        elements.All(element => ElementIndex(element, bindings) == firstIndex &&
                            StorageRoots(element.Expression, [], bindings).SetEquals(firstRoots));
                    foreach (var element in elements)
                        if (!(Symbol(element) is IPropertySymbol { SetMethod: { IsVirtual: false, IsAbstract: false, IsOverride: false } setter } &&
                            setter.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } setterDeclaration &&
                            FunctionBody(setterDeclaration) is BlockSyntax { Statements.Count: 0 }))
                            foreach (var value in values)
                                yield return (element.Expression, value.Value, element, values.Count == 1 && (elements.Length == 1 || sameSlot), value.Arguments);
                }
            }
            // Bind the framework method: a user method named Add is not evidence
            // that it stores its argument. Other helpers are inspected below.
            if (node is InvocationExpressionSyntax call && Symbol(call) is IMethodSymbol method &&
                method.DeclaringSyntaxReferences.Length == 0 && method.ContainingType.OriginalDefinition.ToDisplayString() == "System.Collections.Generic.List<T>" &&
                method.Name is "Add" or "Insert" or "AddRange" or "InsertRange" && Receiver(call.Expression) is { } receiver && model.GetOperation(call) is IInvocationOperation operation)
                foreach (var input in operation.Arguments.Where(input => input.Parameter?.Name is "item" or "collection"))
                    if (input.Value.Syntax is ExpressionSyntax value) yield return (receiver, value, null, true, bindings);
            if (node is InvocationExpressionSyntax copy && ArrayCopy(copy, bindings) is { } range && range.Length is null or > 0)
                yield return (range.Destination, range.Source, null, true, bindings);
            if (FilledArray(node, bindings) is { } fill) yield return (fill.Array, fill.Value, null, true, bindings);
        }
        long? ArrayLength(ExpressionSyntax storage, Bindings? arguments) => storage switch {
            ArrayCreationExpressionSyntax { Initializer: { } initializer } => initializer.Expressions.Count,
            ImplicitArrayCreationExpressionSyntax array => array.Initializer.Expressions.Count,
            InitializerExpressionSyntax initializer when initializer.IsKind(SyntaxKind.ArrayInitializerExpression) => initializer.Expressions.Count,
            ArrayCreationExpressionSyntax array when array.Type.RankSpecifiers.Count == 1 && array.Type.RankSpecifiers[0].Sizes.Count == 1
                => BoundNumber(array.Type.RankSpecifiers[0].Sizes[0], arguments),
            _ => null,
        };
        long? KnownArrayLength(ExpressionSyntax array, Bindings? bindings)
        {
            var lengths = StorageRoots(array, [], bindings).Select(storage => ArrayLength(storage, bindings)).Distinct().ToArray();
            return lengths.Length == 1 ? lengths[0] : null;
        }
        (ExpressionSyntax Source, ExpressionSyntax Destination, long? SourceIndex, long? DestinationIndex, long? Length)? ArrayCopy(
            InvocationExpressionSyntax call, Bindings? bindings = null)
        {
            if (HasBindingErrors(call) || Symbol(call) is not IMethodSymbol method || method.DeclaringSyntaxReferences.Length != 0 ||
                method.ContainingType.SpecialType != SpecialType.System_Array || method.Name is not ("Copy" or "ConstrainedCopy" or "CopyTo") ||
                model.GetOperation(call) is not IInvocationOperation operation) return null;
            var inputs = operation.Arguments.Where(argument => argument.Parameter != null && argument.Value.Syntax is ExpressionSyntax)
                .ToDictionary(argument => argument.Parameter!.Name, argument => (ExpressionSyntax)argument.Value.Syntax);
            if (method.Name == "CopyTo" && Receiver(call.Expression) is { } receiver && inputs.TryGetValue("array", out var target))
                return (receiver, target, 0, inputs.TryGetValue("index", out var index) ? BoundNumber(index, bindings) : null, KnownArrayLength(receiver, bindings));
            if (!inputs.TryGetValue("sourceArray", out var source) || !inputs.TryGetValue("destinationArray", out var destination)) return null;
            long? Number(string name, long? fallback = null) => !inputs.TryGetValue(name, out var expression) ? fallback : BoundNumber(expression, bindings);
            return (source, destination, Number("sourceIndex", 0), Number("destinationIndex", 0), Number("length"));
        }
        (ExpressionSyntax Array, ExpressionSyntax Value, long? Index, long? Length, bool Whole)? FilledArray(
            SyntaxNode node, Bindings? bindings = null)
        {
            if (node is not InvocationExpressionSyntax call || HasBindingErrors(call) || Symbol(call) is not IMethodSymbol method ||
                method.ContainingType.SpecialType != SpecialType.System_Array || method.DeclaringSyntaxReferences.Length != 0 || method.Name != "Fill" ||
                model.GetOperation(call) is not IInvocationOperation invocation) return null;
            var inputs = invocation.Arguments.Where(argument => argument.Parameter != null && argument.Value.Syntax is ExpressionSyntax)
                .ToDictionary(argument => argument.Parameter!.Name, argument => (ExpressionSyntax)argument.Value.Syntax);
            if (!inputs.TryGetValue("array", out var array) || !inputs.TryGetValue("value", out var value)) return null;
            if (inputs.TryGetValue("count", out var count) && BoundNumber(count, bindings) is <= 0) return null;
            return (array, value, inputs.TryGetValue("startIndex", out var index) ? BoundNumber(index, bindings) : 0,
                inputs.TryGetValue("count", out count) ? BoundNumber(count, bindings) : null, !inputs.ContainsKey("count"));
        }
        IEnumerable<(ExpressionSyntax Array, long? Index, long? Length, bool Whole)> SortedArrays(
            SyntaxNode node, Bindings? bindings = null)
        {
            if (node is not InvocationExpressionSyntax call || HasBindingErrors(call) || Symbol(call) is not IMethodSymbol method ||
                method.ContainingType.SpecialType != SpecialType.System_Array || method.DeclaringSyntaxReferences.Length != 0 || method.Name != "Sort" ||
                model.GetOperation(call) is not IInvocationOperation invocation) yield break;
            var inputs = invocation.Arguments.Where(argument => argument.Parameter != null && argument.Value.Syntax is ExpressionSyntax)
                .ToDictionary(argument => argument.Parameter!.Name, argument => (ExpressionSyntax)argument.Value.Syntax);
            if (inputs.TryGetValue("length", out var count) && BoundNumber(count, bindings) is 0 or 1) yield break;
            foreach (var name in new[] { "array", "keys", "items" })
                if (inputs.TryGetValue(name, out var array)) yield return (array,
                    inputs.TryGetValue("index", out var index) ? BoundNumber(index, bindings) : 0,
                    inputs.TryGetValue("length", out var length) ? BoundNumber(length, bindings) : null, !inputs.ContainsKey("length"));
        }
        bool AlwaysReached(SyntaxNode function, SyntaxNode operation) =>
            !operation.Ancestors().TakeWhile(parent => parent != function).Any(parent =>
                parent is ConditionalExpressionSyntax or ConditionalAccessExpressionSyntax || parent is BinaryExpressionSyntax binary &&
                binary.Kind() is SyntaxKind.LogicalAndExpression or SyntaxKind.LogicalOrExpression or SyntaxKind.CoalesceExpression) &&
            operation.Ancestors().TakeWhile(parent => parent != function).OfType<StatementSyntax>().All(statement =>
                statement is BlockSyntax or CheckedStatementSyntax or ExpressionStatementSyntax or LocalDeclarationStatementSyntax or YieldStatementSyntax or TryStatementSyntax { Catches.Count: 0 }) &&
            !function.DescendantNodes().Any(node => FunctionScope(node) == function &&
                (node is GotoStatementSyntax || node.SpanStart < operation.SpanStart && node is ReturnStatementSyntax or ThrowStatementSyntax));
        ExpressionSyntax? ClearedList(SyntaxNode node) => node is InvocationExpressionSyntax call && !HasBindingErrors(call) &&
            Symbol(call) is IMethodSymbol method && method.DeclaringSyntaxReferences.Length == 0 && method.Name == "Clear" &&
            method.ContainingType.OriginalDefinition.ToDisplayString() == "System.Collections.Generic.List<T>" ? Receiver(call.Expression) : null;
        bool ListType(ITypeSymbol? type) => type?.OriginalDefinition.ToDisplayString() == "System.Collections.Generic.List<T>";
        (ExpressionSyntax Container, string Name, Dictionary<string, ExpressionSyntax> Inputs)? ListOperation(SyntaxNode node)
        {
            if (node is not InvocationExpressionSyntax call || HasBindingErrors(call) || Symbol(call) is not IMethodSymbol method ||
                method.DeclaringSyntaxReferences.Length != 0 || !ListType(method.ContainingType) ||
                Receiver(call.Expression) is not { } receiver || model.GetOperation(call) is not IInvocationOperation invocation) return null;
            return (receiver, method.Name, invocation.Arguments.Where(argument => argument.Parameter != null && argument.Value.Syntax is ExpressionSyntax)
                .ToDictionary(argument => argument.Parameter!.Name, argument => (ExpressionSyntax)argument.Value.Syntax));
        }
        (ExpressionSyntax Array, long? Index, long? Length, bool Whole)? ReversedArray(SyntaxNode node, Bindings? bindings = null)
        {
            if (node is not InvocationExpressionSyntax call || HasBindingErrors(call) || Symbol(call) is not IMethodSymbol method ||
                method.ContainingType.SpecialType != SpecialType.System_Array || method.DeclaringSyntaxReferences.Length != 0 || method.Name != "Reverse" ||
                model.GetOperation(call) is not IInvocationOperation invocation) return null;
            var inputs = invocation.Arguments.Where(argument => argument.Parameter != null && argument.Value.Syntax is ExpressionSyntax)
                .ToDictionary(argument => argument.Parameter!.Name, argument => (ExpressionSyntax)argument.Value.Syntax);
            if (!inputs.TryGetValue("array", out var array)) return null;
            if (inputs.TryGetValue("length", out var count) && BoundNumber(count, bindings) is 0 or 1) return null;
            return (array, inputs.TryGetValue("index", out var index) ? BoundNumber(index, bindings) : 0,
                inputs.TryGetValue("length", out var length) ? BoundNumber(length, bindings) : null, !inputs.ContainsKey("length"));
        }
        IEnumerable<ContainerEffect> PopulationWrites(SyntaxNode node, Bindings? arguments, HashSet<(SyntaxNode, string)> methods,
            IReadOnlyList<SyntaxNode>? position = null, bool definite = true)
        {
            position ??= [node];
            if (UnexpandedLoopBody(node, position)) yield break;
            foreach (var (container, value, element, established, bindings) in ContainerWrites(node, arguments))
                yield return new(container, value, bindings, node, position, definite && established, element);
            if (ClearedList(node) is { } cleared) yield return new(cleared, null, arguments, node, position, definite);
            if (ReversedArray(node, arguments) is { } reversed) yield return new(reversed.Array, null, arguments, node, position, definite);
            foreach (var sorted in SortedArrays(node, arguments)) yield return new(sorted.Array, null, arguments, node, position, definite);
            if (ListOperation(node) is { } list) yield return new(list.Container, null, arguments, node, position, definite);
            // An opaque call can change a passed list. Do not let the precise
            // removal path silently discard that boundary when replaying slots.
            if (node is InvocationExpressionSyntax opaque && SourceFunction(opaque) == null)
                foreach (var argument in opaque.ArgumentList.Arguments)
                    if (StorageRoots(argument.Expression, [], arguments).Any(root => ListType(model.GetTypeInfo(root).Type)))
                        yield return new(argument.Expression, null, arguments, node, position, false);
            foreach (var (declaration, operations, bindings, established, phase) in ExecutedBodies(node, arguments, position))
            {
                var key = (declaration, BindingKey(bindings));
                if (!methods.Add(key)) continue;
                foreach (var operation in operations)
                    foreach (var write in PopulationWrites(operation, bindings, methods,
                        phase == null ? [..position, operation] : [..position, phase, operation], definite && established && AlwaysReached(declaration, operation))) yield return write;
                methods.Remove(key);
            }
        }
        bool RelatedCallableStorage(ExpressionSyntax expression, SyntaxNode call, HashSet<ISymbol> targets, HashSet<ISymbol> visiting,
            long? selectedIndex = null, SyntaxNode? useAt = null, Action<StoredElement>? collect = null, Bindings? initialArguments = null,
            IReadOnlyList<SyntaxNode>? initialPosition = null, Action? preciseContainer = null)
        {
            var seen = new HashSet<(ExpressionSyntax, string, long?)>();
            var methods = new HashSet<IMethodSymbol>(SymbolEqualityComparer.Default);
            int Compare(IReadOnlyList<SyntaxNode> left, IReadOnlyList<SyntaxNode> right)
            {
                for (var i = 0; i < Math.Min(left.Count, right.Count); i++)
                {
                    var difference = PositionPart(left[i]).CompareTo(PositionPart(right[i]));
                    if (difference != 0) return difference;
                }
                return left.Count.CompareTo(right.Count);
            }
            bool BackEdge(SyntaxNode node, SyntaxNode at) => node.Ancestors().Any(loop => IsLoop(loop) && loop.Span.Contains(at.Span)) ||
                nodes.OfType<GotoStatementSyntax>().Any(jump => FunctionScope(jump) == FunctionScope(at));
            bool Ordered(SyntaxNode node, SyntaxNode at, bool bound) => !HasBindingErrors(node) && node.Span.End < at.SpanStart &&
                FunctionScope(node) == FunctionScope(at) && (bound || FunctionScope(at) == FunctionScope(call)) &&
                node.Parent is ExpressionStatementSyntax { Parent: BlockSyntax block } && block.Span.Contains(at.Span) && !BackEdge(node, at);
            bool ListIndexer(ExpressionSyntax element) => Symbol(element) is IPropertySymbol property &&
                property.IsIndexer && property.DeclaringSyntaxReferences.Length == 0 &&
                property.ContainingType.OriginalDefinition.ToDisplayString() == "System.Collections.Generic.List<T>";
            bool StableListSlot(ExpressionSyntax container, SyntaxNode after, SyntaxNode at)
            {
                var roots = StorageRoots(container, []);
                foreach (var invocation in nodes.OfType<InvocationExpressionSyntax>().Where(invocation =>
                    invocation.SpanStart > after.Span.End && invocation.SpanStart < at.SpanStart && FunctionScope(invocation) == FunctionScope(at)))
                {
                    if (Symbol(invocation) is not IMethodSymbol method) return false;
                    var receiver = Receiver(invocation.Expression);
                    if (receiver != null && StorageRoots(receiver, []).Overlaps(roots) &&
                        !(method.DeclaringSyntaxReferences.Length == 0 && method.ContainingType.OriginalDefinition.ToDisplayString() == "System.Collections.Generic.List<T>" &&
                          method.Name is "Add" or "AddRange" or "ToArray" or "Contains" or "IndexOf" or "LastIndexOf" or "BinarySearch")) return false;
                    if (invocation.ArgumentList.Arguments.Any(argument => StorageRoots(argument.Expression, []).Overlaps(roots))) return false;
                }
                return true;
            }
            List<StoredElement>? ListContents(ExpressionSyntax storage, List<ContainerEffect> effects,
                Bindings? arguments, SyntaxNode at, IReadOnlyList<SyntaxNode> position)
            {
                if (storage is not BaseObjectCreationExpressionSyntax creation || !ListType(model.GetTypeInfo(creation).Type) ||
                    HasBindingErrors(creation)) return null;
                if (creation.ArgumentList?.Arguments.Count > 0 && !(model.GetOperation(creation) is IObjectCreationOperation created &&
                    created.Arguments.All(argument => argument.Parameter?.Name == "capacity"))) return null;
                var slots = (creation.Initializer?.Expressions ?? []).Select(value => new StoredElement(value, arguments, value, [value])).ToList();
                var ordered = effects.GroupBy(effect => (effect.Operation, Position: string.Join('/', effect.Position.Select(PositionPart))))
                    .Select(group => group.First()).ToList();
                ordered.Sort((left, right) => Compare(left.Position, right.Position));
                foreach (var effect in ordered)
                {
                    var top = effect.Position[0];
                    if (!effect.Definite || HasBindingErrors(effect.Operation) || StorageRoots(effect.Container, [], effect.Arguments).Count != 1 ||
                        !(Ordered(top, at, arguments != null) || top == position[0] && effect.Position.Count > 1 &&
                          Compare(effect.Position, position) < 0 && !BackEdge(top, at))) return null;
                    StoredElement Item(ExpressionSyntax value) => new(value, effect.Arguments, top, effect.Position);
                    if (effect.Operation is AssignmentExpressionSyntax assignment && effect.Element is { } element && ListIndexer(element))
                    {
                        if (!assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) || ElementIndex(element, effect.Arguments) is not { } slot || slot < 0 || slot >= slots.Count) return null;
                        slots[(int)slot] = Item(effect.Value!);
                        continue;
                    }
                    if (ListOperation(effect.Operation) is not { } operation) return null;
                    long? Number(string name, long? fallback = null) => operation.Inputs.TryGetValue(name, out var input) ? BoundNumber(input, effect.Arguments) : fallback;
                    switch (operation.Name)
                    {
                        case "Add" when operation.Inputs.TryGetValue("item", out var value): slots.Add(Item(value)); break;
                        case "Insert" when operation.Inputs.TryGetValue("item", out var value) && Number("index") is { } index && index >= 0 && index <= slots.Count:
                            slots.Insert((int)index, Item(value)); break;
                        case "Clear": slots.Clear(); break;
                        case "RemoveAt" when Number("index") is { } index && index >= 0 && index < slots.Count:
                            slots.RemoveAt((int)index); break;
                        case "RemoveRange" when Number("index") is { } index && Number("count") is { } count && index >= 0 && count >= 0 && index + count <= slots.Count:
                            slots.RemoveRange((int)index, (int)count); break;
                        case "Reverse" when Number("index", 0) is { } index && Number("count", slots.Count) is { } count && index >= 0 && count >= 0 && index + count <= slots.Count:
                            slots.Reverse((int)index, (int)count); break;
                        case "Remove" when operation.Inputs.TryGetValue("item", out var removed):
                        {
                            var removeRoots = StorageRoots(removed, [], effect.Arguments);
                            // Distinct lambda methods are unequal delegates. Only use
                            // this identity when allocations belong to this call scope;
                            // closures manufactured by separate helper calls stay unknown.
                            if (removeRoots.Count != 1 || removeRoots.Single() is not AnonymousFunctionExpressionSyntax removeLambda ||
                                FunctionScope(removeLambda) != FunctionScope(call)) return null;
                            var found = -1;
                            for (var slot = 0; slot < slots.Count; slot++)
                            {
                                var roots = StorageRoots(slots[slot].Value, [], slots[slot].Arguments);
                                if (roots.Count != 1 || roots.Single() is not AnonymousFunctionExpressionSyntax lambda || FunctionScope(lambda) != FunctionScope(call)) return null;
                                if (lambda == removeLambda) { found = slot; break; }
                            }
                            if (found >= 0) slots.RemoveAt(found);
                            break;
                        }
                        case "Contains": case "IndexOf": case "LastIndexOf": case "BinarySearch": case "ToArray": break;
                        default: return null;
                    }
                }
                return slots;
            }
            bool Related(ExpressionSyntax input, Bindings? outerArguments = null, SyntaxNode? at = null,
                long? index = null, IReadOnlyList<SyntaxNode>? position = null)
            {
                at ??= useAt ?? call;
                position ??= [at];
                foreach (var projected in StorageValues(input, [], outerArguments, position: position))
                {
                    var storage = projected.Value;
                    var arguments = projected.Arguments;
                    // One lambda syntax can represent closures from different factory
                    // calls. Only the same syntax AND bindings form a recursion cycle.
                    var key = (storage, string.Join('/', position.Select(PositionPart)) + ":" + BindingKey(arguments), index);
                    if (!seen.Add(key)) continue;
                    try
                    {
                        if (RefCall(storage) == null && (storage is AnonymousFunctionExpressionSyntax || model.GetTypeInfo(storage).Type?.TypeKind == TypeKind.Delegate ||
                            storage is IdentifierNameSyntax or GenericNameSyntax or MemberAccessExpressionSyntax or MemberBindingExpressionSyntax && Symbol(storage) is IMethodSymbol))
                        {
                            if (collect != null) { collect(new(storage, arguments, at, position)); continue; }
                            if (call is InvocationExpressionSyntax invoked &&
                                CallableSources(storage, invoked, new(targets, SymbolEqualityComparer.Default), new(visiting, SymbolEqualityComparer.Default)).Shared) return true;
                            if (arguments != null && storage is AnonymousFunctionExpressionSyntax lambda)
                            {
                                var result = lambda.Body as ExpressionSyntax ?? (lambda.Body is BlockSyntax { Statements.Count: 1 } block &&
                                    block.Statements[0] is ReturnStatementSyntax lambdaReturn ? lambdaReturn.Expression : null);
                                if (result != null && Unwrap(result) is InvocationExpressionSyntax invocation &&
                                    Symbol(invocation) is IMethodSymbol { MethodKind: MethodKind.DelegateInvoke } &&
                                    Related(invocation.Expression, arguments, at, position: position)) return true;
                            }
                            continue;
                        }
                        var effects = new List<ContainerEffect>();
                        foreach (var node in nodes)
                        {
                            if (FunctionScope(node) == FunctionScope(at) && Compare([node], position) >= 0 && !BackEdge(node, at)) continue;
                            var scope = FunctionScope(storage);
                            if (arguments != null && scope != FunctionScope(call) && FunctionScope(node) != scope) continue;
                            foreach (var effect in PopulationWrites(node, arguments, []))
                            {
                                if (EvaluatedBeforeOperation(effect.Position, position)) continue;
                                if (FunctionScope(node) == FunctionScope(at) && Compare(effect.Position, position) >= 0 && !BackEdge(node, at)) continue;
                                if (StorageRoots(effect.Container, [], effect.Arguments).Contains(storage)) effects.Add(effect);
                            }
                        }
                        if (ListContents(storage, effects, arguments, at, position) is { } slots)
                        {
                            if (input == expression && StorageRoots(expression, [], initialArguments).Count == 1 &&
                                index is >= 0 && index < slots.Count) preciseContainer?.Invoke();
                            var selected = index is >= 0 && index < slots.Count ? new[] { slots[(int)index.Value] } : slots.AsEnumerable();
                            if (selected.Any(slot => Related(slot.Value, slot.Arguments, slot.At, position: slot.Position))) return true;
                            continue;
                        }
                        // A helper contributes an ordered sequence, not a bag of
                        // every value it ever copied. Only guaranteed operations
                        // on one established container may discard older contents.
                        ContainerEffect? cutoff = null;
                        foreach (var effect in effects)
                        {
                            var top = effect.Position[0];
                            if (!effect.Definite || !(Ordered(top, at, arguments != null) || top == position[0] && effect.Position.Count > 1 &&
                                Compare(effect.Position, position) < 0 && !BackEdge(top, at))) continue;
                            var roots = StorageRoots(effect.Container, [], effect.Arguments);
                            if (roots.Count != 1) continue;
                            var resets = ClearedList(effect.Operation) != null || ReversedArray(effect.Operation, effect.Arguments) != null ||
                                SortedArrays(effect.Operation, effect.Arguments).Any(sorted => sorted.Array == effect.Container);
                            if (FilledArray(effect.Operation, effect.Arguments) is { } fill && (fill.Whole ||
                                index != null && fill.Index != null && fill.Length != null && index >= fill.Index && index - fill.Index < fill.Length)) resets = true;
                            if (index != null && effect.Operation is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) &&
                                effect.Element is { } element && ElementIndex(element, effect.Arguments) == index &&
                                (model.GetTypeInfo(element.Expression).Type is IArrayTypeSymbol || ListIndexer(element) && StableListSlot(element.Expression, top, at))) resets = true;
                            if (index != null && effect.Operation is InvocationExpressionSyntax copy && ArrayCopy(copy, effect.Arguments) is { } range &&
                                range.DestinationIndex != null && range.Length != null && index >= range.DestinationIndex && index - range.DestinationIndex < range.Length) resets = true;
                            if (resets && (cutoff == null || Compare(effect.Position, cutoff.Position) > 0)) cutoff = effect;
                        }
                        if (cutoff == null)
                        {
                            if (RefCall(storage) is { } replacement)
                            {
                                if (RefValues(replacement, storage, arguments).Values.Any(value => Related(value.Value, value.Arguments, value.At, index))) return true;
                            }
                            else if (RetrievedValues(storage, new(visiting, SymbolEqualityComparer.Default)).Shared) return true;
                            else if (storage is InvocationExpressionSyntax snapshot && Symbol(snapshot) is IMethodSymbol copyMethod && copyMethod.DeclaringSyntaxReferences.Length == 0 &&
                                (copyMethod.Name == "ToArray" && copyMethod.ContainingType.OriginalDefinition.ToDisplayString() == "System.Collections.Generic.List<T>" ||
                                 copyMethod.Name == "Clone" && copyMethod.ContainingType.SpecialType == SpecialType.System_Array) && Receiver(snapshot.Expression) is { } sourceContainer)
                            {
                                if (Related(sourceContainer, arguments, snapshot, index)) return true;
                            }
                            else if (storage is InvocationExpressionSyntax returned && Symbol(returned) is IMethodSymbol method &&
                                methods.Add(method.OriginalDefinition) && method.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } function)
                            {
                                var bindings = CallArguments(returned, arguments);
                                var returns = function.DescendantNodes().OfType<ReturnStatementSyntax>().Where(result => FunctionScope(result) == function)
                                    .Select(result => result.Expression).OfType<ExpressionSyntax>();
                                if (FunctionBody(function) is ExpressionSyntax body) returns = returns.Append(body);
                                try { if (returns.Any(result => Related(result, bindings, at, index, position))) return true; }
                                finally { methods.Remove(method.OriginalDefinition); }
                            }
                            else
                            {
                                var initializer = storage switch {
                                    ArrayCreationExpressionSyntax array => array.Initializer,
                                    ImplicitArrayCreationExpressionSyntax array => array.Initializer,
                                    InitializerExpressionSyntax array => array,
                                    _ => null,
                                };
                                if (initializer?.IsKind(SyntaxKind.ArrayInitializerExpression) == true && index is >= 0 && index < initializer.Expressions.Count)
                                {
                                    if (Related(initializer.Expressions[(int)index.Value], arguments, at, position: position)) return true;
                                }
                                else if (storage.ChildNodes().OfType<ExpressionSyntax>().Any(child => Related(child, arguments, at, position: position))) return true;
                            }
                        }
                        foreach (var effect in effects)
                        {
                            if (cutoff != null && FunctionScope(effect.Position[0]) == FunctionScope(at) && !BackEdge(effect.Position[0], at) &&
                                Compare(effect.Position, cutoff.Position) < 0) continue;
                            var sorted = SortedArrays(effect.Operation, effect.Arguments).Where(item => item.Array == effect.Container).ToArray();
                            if (sorted.Length > 0)
                            {
                                var sort = sorted[0];
                                var length = sort.Whole ? ArrayLength(storage, arguments) : sort.Length;
                                // Sorting establishes a permutation, not the comparator's
                                // result. Inspect possible pre-sort slots without executing it.
                                if (index != null && sort.Index != null && length != null && (index < sort.Index || index - sort.Index >= length))
                                {
                                    if (Related(effect.Container, effect.Arguments, effect.Position[0], index, effect.Position)) return true;
                                }
                                else if (sort.Index is >= 0 && length is >= 0 and <= 256)
                                {
                                    for (long slot = sort.Index.Value; slot - sort.Index < length; slot++)
                                        if (Related(effect.Container, effect.Arguments, effect.Position[0], slot, effect.Position)) return true;
                                }
                                else if (ArrayLength(storage, arguments) is >= 0 and <= 256 and var count)
                                {
                                    for (long slot = 0; slot < count; slot++)
                                        if (Related(effect.Container, effect.Arguments, effect.Position[0], slot, effect.Position)) return true;
                                }
                                else if (Related(effect.Container, effect.Arguments, effect.Position[0], position: effect.Position)) return true;
                                continue;
                            }
                            if (ReversedArray(effect.Operation, effect.Arguments) is { } reverse)
                            {
                                var length = reverse.Whole ? ArrayLength(storage, arguments) : reverse.Length;
                                if (index != null && reverse.Index != null && length is >= 0)
                                {
                                    var mapped = index >= reverse.Index && index - reverse.Index < length ? reverse.Index + length - 1 - (index - reverse.Index) : index;
                                    if (Related(effect.Container, effect.Arguments, effect.Position[0], mapped, effect.Position)) return true;
                                }
                                else if (ArrayLength(storage, arguments) is >= 0 and <= 256 and var count)
                                {
                                    for (long slot = 0; slot < count; slot++)
                                        if (Related(effect.Container, effect.Arguments, effect.Position[0], slot, effect.Position)) return true;
                                }
                                else if (Related(effect.Container, effect.Arguments, effect.Position[0], position: effect.Position)) return true;
                                continue;
                            }
                            if (effect.Value is not { } value) continue;
                            var bindings = effect.Arguments;
                            if (index != null && effect.Element is { } element &&
                                model.GetTypeInfo(element.Expression).Type is IArrayTypeSymbol && ElementIndex(element, bindings) is { } written && written != index) continue;
                            if (FilledArray(effect.Operation, bindings) is { Whole: false } fill && index != null && fill.Index != null && fill.Length != null &&
                                (index < fill.Index || index - fill.Index >= fill.Length)) continue;
                            long? sourceIndex = null;
                            if (effect.Operation is InvocationExpressionSyntax copy && ArrayCopy(copy, bindings) is { } range)
                            {
                                if (range.Length is <= 0) continue;
                                if (index != null && range.DestinationIndex != null && range.Length != null)
                                {
                                    if (index < range.DestinationIndex || index - range.DestinationIndex >= range.Length) continue;
                                    sourceIndex = range.SourceIndex + index - range.DestinationIndex;
                                }
                            }
                            if (Related(value, bindings, effect.Position[0], sourceIndex, effect.Position)) return true;
                        }
                    }
                    finally { seen.Remove(key); }
                }
                return false;
            }
            return Related(expression, initialArguments, index: selectedIndex, position: initialPosition);
        }
        ValueSources FunctionResult(InvocationExpressionSyntax call, IMethodSymbol method, SyntaxNode function, HashSet<ISymbol> visiting)
        {
            // A void call can have effects, but it cannot supply a value to a
            // later use. Its arguments and body effects are analyzed separately.
            if (method.ReturnsVoid) return ValueSources.Empty;
            if (!resolvingFunctions.Add(method))
            {
                // Recursion alone is unrelated to workflow variables. Only keep
                // an unresolved result when a function in this cycle uses one.
                var related = resolvingFunctions.SelectMany(symbol => symbol.DeclaringSyntaxReferences)
                    .SelectMany(reference => reference.GetSyntax().DescendantNodes().OfType<ExpressionSyntax>())
                    .Any(expression => expression is InvocationExpressionSyntax invocation && lookupArguments.ContainsKey(invocation) ||
                        expression is MemberAccessExpressionSyntax member && IsValue(Symbol(member)) && Handle(member.Expression, new(SymbolEqualityComparer.Default)) != null ||
                        Symbol(expression) is ILocalSymbol && RetrievedValues(expression, new(visiting, SymbolEqualityComparer.Default)).Relevant);
                return related ? ValueSources.Unknown : ValueSources.Empty;
            }
            try
            {
                CSharpSyntaxNode? body = function switch {
                    LocalFunctionStatementSyntax local => (CSharpSyntaxNode?)local.ExpressionBody?.Expression ?? local.Body,
                    AnonymousFunctionExpressionSyntax anonymous => anonymous.Body,
                    _ => null,
                };
                var result = body as ExpressionSyntax ??
                    (body is BlockSyntax { Statements.Count: 1 } block && block.Statements[0] is ReturnStatementSyntax returned ? returned.Expression : null);
                // Only a single return with no parameters has an established
                // source here. More involved helpers keep an unresolved result
                // when their body consumes a workflow value.
                if (result != null && method.Parameters.Length == 0 && !method.IsAsync && !method.ReturnsByRef &&
                    !method.ReturnsByRefReadonly && method.ReturnType.TypeKind != TypeKind.Delegate &&
                    !HasBindingErrors(call) && !HasBindingErrors(result))
                    return CopiedValue(RetrievedValues(result, new(visiting, SymbolEqualityComparer.Default)), method.ReturnType);
                var relevant = function.DescendantNodes().OfType<ExpressionSyntax>()
                    .Where(expression => method.ReturnType.TypeKind == TypeKind.Delegate || FunctionScope(expression) == function)
                    .Any(expression => RetrievedValues(expression, new(visiting, SymbolEqualityComparer.Default)).Relevant);
                relevant |= call.ArgumentList.Arguments.Any(argument => RetrievedValues(argument.Expression, new(visiting, SymbolEqualityComparer.Default)).Relevant);
                return relevant ? ValueSources.Unknown : ValueSources.Empty;
            }
            finally { resolvingFunctions.Remove(method); }
        }
        ValueSources InitializedValue(BaseObjectCreationExpressionSyntax creation, HashSet<ISymbol> visiting)
        {
            if (creation.Initializer == null) return ValueSources.Empty;
            var state = ValueSources.Empty;
            var unsupported = model.GetTypeInfo(creation).Type?.IsValueType != true;
            var related = creation.ArgumentList?.Arguments.Any(argument => RetrievedValues(argument.Expression, new(visiting, SymbolEqualityComparer.Default)).Relevant) == true;
            foreach (var entry in creation.Initializer.Expressions)
            {
                if (entry is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) &&
                    assignment.Right is not InitializerExpressionSyntax &&
                    !HasBindingErrors(assignment) && Symbol(assignment.Left) is { } member &&
                    (member is IFieldSymbol { IsStatic: false, RefKind: RefKind.None } || member is IPropertySymbol property && AutoProperty(property)))
                {
                    var type = member is IFieldSymbol field ? field.Type : ((IPropertySymbol)member).Type;
                    var value = ScalarValue(type) ? ValueSources.Empty : RetrievedValues(assignment.Right, new(visiting, SymbolEqualityComparer.Default));
                    state = SetMember(state, [member], value);
                }
                else
                {
                    unsupported = true;
                    related |= RetrievedValues(entry, new(visiting, SymbolEqualityComparer.Default)).Relevant;
                }
            }
            // A custom setter or nested initializer can affect other members.
            // Do not retain a precise snapshot across that executable code.
            return related || unsupported && state.Relevant ? ValueSources.Unknown : state;
        }
        ValueSources RetrievedValues(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            // Target-typed branches can invoke an implicit user conversion. Its
            // result is not established to be the original retrieved object.
            if (valueOrigins.TryGetValue(expression, out var cached)) return cached;
            if (!resolvingValues.Add(expression)) return ValueSources.Empty;
            var origins = ResolveValues(expression, visiting);
            if (model.GetConversion(expression).IsUserDefined && origins.Relevant) origins = ValueSources.Computed;
            else if (origins.Relevant && model.GetTypeInfo(expression).Type is INamedTypeSymbol type && type.DeclaringSyntaxReferences.Length > 0)
                origins = origins with { ReceiverTypes = (origins.ReceiverTypes ?? []).Append(type).Distinct<ITypeSymbol>(SymbolEqualityComparer.Default).ToArray() };
            resolvingValues.Remove(expression);
            valueOrigins[expression] = origins;
            return origins;
        }
        ValueSources ResolveValues(ExpressionSyntax expression, HashSet<ISymbol> visiting)
        {
            expression = Unwrap(expression);
            if (expression is MemberAccessExpressionSyntax member && IsValue(Symbol(member)))
            {
                var handle = Handle(member.Expression, visiting);
                return handle == null ? ValueSources.Empty : new([(handle.ArgumentList.Arguments[0].Expression, false)]);
            }
            if (expression is InvocationExpressionSyntax lookup && lookupArguments.TryGetValue(lookup, out var argument))
                return new([(argument, false)]);
            if (expression is InvocationExpressionSyntax call && Symbol(call) is IMethodSymbol callable)
            {
                // XML selection returns a node/collection, not a scalar. Keep
                // subsequent uses visible without assuming an arbitrary XPath
                // navigator or custom XML implementation returned the same tree.
                if (XmlSelection(callable) && Receiver(call.Expression) is { } xmlReceiver && !HasBindingErrors(call))
                {
                    var source = RetrievedValues(xmlReceiver, visiting);
                    return source.Unresolved || source.Origins.Count > 0 ? ValueSources.Unknown : source.Relevant ? ValueSources.Computed : ValueSources.Empty;
                }
                if (callable.MethodKind == MethodKind.LocalFunction && callable.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } function)
                    return FunctionResult(call, callable, function, visiting);
                if (callable.MethodKind == MethodKind.DelegateInvoke)
                    return CallableSources(call.Expression, call, new(SymbolEqualityComparer.Default), visiting);
            }
            if (expression is BaseObjectCreationExpressionSyntax { Initializer: not null } creation)
                return InitializedValue(creation, visiting);
            // These are syntactic source alternatives, not a selected runtime
            // branch. Keep every known source, including when another arm is a
            // fresh object or null, and mark later effects as conditional.
            ExpressionSyntax[]? alternatives = expression switch {
                ConditionalExpressionSyntax choice => [choice.WhenTrue, choice.WhenFalse],
                BinaryExpressionSyntax coalescing when coalescing.IsKind(SyntaxKind.CoalesceExpression) => [coalescing.Left, coalescing.Right],
                SwitchExpressionSyntax selection => selection.Arms.Select(arm => arm.Expression).ToArray(),
                _ => null,
            };
            if (alternatives != null)
            {
                var branches = alternatives.Select(branch => RetrievedValues(branch, new(visiting, SymbolEqualityComparer.Default))).ToArray();
                return JoinSources(branches);
            }
            if (expression is AssignmentExpressionSyntax assignment && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) && !HasBindingErrors(assignment))
                return RetrievedValues(assignment.Right, visiting);
            if (Symbol(expression) is IFieldSymbol field)
            {
                if (LocalObjectMember(expression)) return MemberSources(expression, visiting);
                // Instance fields belong to the retrieved receiver. Helper/static
                // storage has no such receiver and retains its unresolved source.
                var receiver = field.IsStatic ? null : ValueReceiver(expression);
                var source = receiver == null ? ValueSources.Empty : RetrievedValues(receiver, new(visiting, SymbolEqualityComparer.Default));
                if (source.Relevant || receiver != null && model.GetTypeInfo(receiver).Type?.IsValueType == true)
                {
                    if (ScalarValue(field.Type)) return source.Relevant ? ValueSources.Computed : ValueSources.Empty;
                    return source.Member(field);
                }
                return MemberSources(expression, visiting);
            }
            if (Symbol(expression) is IPropertySymbol property)
            {
                if (LocalObjectMember(expression)) return MemberSources(expression, visiting);
                var receiver = ValueReceiver(expression);
                var source = receiver == null ? ValueSources.Empty : RetrievedValues(receiver, new(visiting, SymbolEqualityComparer.Default));
                if (ValueProjection(property, expression)) return property.ContainingType.OriginalDefinition.SpecialType == SpecialType.System_Nullable_T
                    ? source : source.Member(property);
                if (AutoProperty(property) && (source.Relevant || receiver != null && model.GetTypeInfo(receiver).Type?.IsValueType == true))
                {
                    if (ScalarValue(property.Type)) return source.Relevant ? ValueSources.Computed : ValueSources.Empty;
                    return source.Member(property);
                }
                var stored = MemberSources(expression, new(visiting, SymbolEqualityComparer.Default));
                if (stored.Relevant) return stored;
                return source.Relevant ? ValueSources.Computed : ValueSources.Empty;
            }
            // Built-in casts and projections retain the origin of a retrieved
            // value. A user-defined conversion or method result can be a different
            // object; do not pretend it is an alias of the workflow variable.
            if (expression is CastExpressionSyntax cast && BuiltInCast(cast))
            {
                var source = RetrievedValues(cast.Expression, visiting);
                return CopiedValue(source, model.GetTypeInfo(cast).Type);
            }
            if (expression is BinaryExpressionSyntax { RawKind: (int)SyntaxKind.AsExpression } asExpression && !HasBindingErrors(asExpression))
                return CopiedValue(RetrievedValues(asExpression.Left, visiting), model.GetTypeInfo(asExpression).Type);
            if (expression is PostfixUnaryExpressionSyntax { RawKind: (int)SyntaxKind.SuppressNullableWarningExpression } suppressed)
                return RetrievedValues(suppressed.Operand, visiting);
            if (expression is CheckedExpressionSyntax checkedValue)
                return RetrievedValues(checkedValue.Expression, visiting);
            if (expression is MemberAccessExpressionSyntax projected)
                return RetrievedValues(projected.Expression, visiting);
            if (expression is ElementAccessExpressionSyntax or ElementBindingExpressionSyntax)
            {
                var receiver = ValueReceiver(expression);
                var source = receiver == null ? ValueSources.Empty : RetrievedValues(receiver, visiting);
                return ScalarValue(model.GetTypeInfo(expression).Type) && source.Relevant ? ValueSources.Computed : source with { Members = null };
            }
            if (expression is ConditionalAccessExpressionSyntax conditional)
                return RetrievedValues(conditional.WhenNotNull, visiting);
            if (expression is MemberBindingExpressionSyntax && ValueReceiver(expression) is { } bindingReceiver)
                return RetrievedValues(bindingReceiver, visiting);
            if (expression is TupleExpressionSyntax tuple)
                return tuple.Arguments.Any(a => RetrievedValues(a.Expression, new(visiting, SymbolEqualityComparer.Default)).Relevant)
                    ? ValueSources.Unknown : ValueSources.Empty;
            if (expression is RefExpressionSyntax reference)
                return RetrievedValues(reference.Expression, visiting).Relevant ? ValueSources.Unknown : ValueSources.Empty;
            if (Symbol(expression) is ILocalSymbol) return LocalSources(expression, visiting);
            // Keep a dependency on inputs of computations/calls, separately from
            // aliases. Do not descend into deferred functions or unevaluated nameof.
            if (expression is AnonymousFunctionExpressionSyntax ||
                model.GetOperation(expression) is Microsoft.CodeAnalysis.Operations.INameOfOperation) return ValueSources.Empty;
            bool RelatedInput(SyntaxNode node) => node.ChildNodes().Any(child => child is ExpressionSyntax input
                ? RetrievedValues(input, new(visiting, SymbolEqualityComparer.Default)).Relevant : RelatedInput(child));
            return RelatedInput(expression) ? ValueSources.Computed : ValueSources.Empty;
        }
        bool BuiltInCast(CastExpressionSyntax cast)
        {
            var type = model.GetTypeInfo(cast.Type).Type;
            if (type == null || HasBindingErrors(cast)) return false;
            var conversion = model.ClassifyConversion(cast.Expression, type);
            return conversion.Exists && !conversion.IsUserDefined;
        }
        bool CallsReceiver(ExpressionSyntax expression) => expression switch {
            InvocationExpressionSyntax => true,
            MemberAccessExpressionSyntax member => CallsReceiver(member.Expression),
            ElementAccessExpressionSyntax element => CallsReceiver(element.Expression),
            ConditionalAccessExpressionSyntax conditional => CallsReceiver(conditional.Expression) || CallsReceiver(conditional.WhenNotNull),
            ParenthesizedExpressionSyntax parenthesized => CallsReceiver(parenthesized.Expression),
            _ => false,
        };
        IEnumerable<ExpressionSyntax> ReceiverPath(ExpressionSyntax expression)
        {
            // Index/call arguments are independent inputs, not projections of
            // the receiver whose identity is being followed.
            ExpressionSyntax[] receivers = expression switch {
                MemberAccessExpressionSyntax member => [member.Expression],
                ElementAccessExpressionSyntax element => [element.Expression],
                ConditionalAccessExpressionSyntax conditional => [conditional.Expression, conditional.WhenNotNull],
                ParenthesizedExpressionSyntax parentheses => [parentheses.Expression],
                InvocationExpressionSyntax call => [call.Expression],
                _ => [],
            };
            foreach (var receiver in receivers)
                foreach (var nested in ReceiverPath(receiver)) yield return nested;
            yield return expression;
        }
        SyntaxNode? Mutation(SyntaxNode node)
        {
            node = AssignmentTarget(node);
            if (node.Parent is AssignmentExpressionSyntax assignment && assignment.Left == node)
                return assignment;
            if (node.Parent is PrefixUnaryExpressionSyntax prefixUse &&
                (prefixUse.IsKind(SyntaxKind.PreIncrementExpression) || prefixUse.IsKind(SyntaxKind.PreDecrementExpression))) return prefixUse;
            if (node.Parent is PostfixUnaryExpressionSyntax postfixUse &&
                (postfixUse.IsKind(SyntaxKind.PostIncrementExpression) || postfixUse.IsKind(SyntaxKind.PostDecrementExpression))) return postfixUse;
            return null;
        }
        bool LocalOnlyUpdate(SyntaxNode use, SyntaxNode mutation)
        {
            if (use is not ExpressionSyntax expression || Symbol(Unwrap(expression)) is not ILocalSymbol { RefKind: RefKind.None } local ||
                local.Type.TypeKind == TypeKind.Dynamic || HasBindingErrors(mutation)) return false;
            // Ref aliases, user operators and conversions can affect an input
            // object. Built-in updates of an ordinary local cannot write it back.
            return model.GetOperation(mutation) switch {
                ICompoundAssignmentOperation operation => operation.OperatorMethod == null &&
                    !operation.InConversion.IsUserDefined && !operation.OutConversion.IsUserDefined &&
                    operation.Target is ILocalReferenceOperation,
                IIncrementOrDecrementOperation operation => operation.OperatorMethod == null && operation.Target is ILocalReferenceOperation,
                ICoalesceAssignmentOperation operation => operation.Target is ILocalReferenceOperation,
                _ => false,
            };
        }
        bool LocalValueStorage(IOperation? storage) => storage switch {
            ILocalReferenceOperation local => local.Local.RefKind == RefKind.None && local.Type?.IsValueType == true,
            IFieldReferenceOperation field => !field.Field.IsStatic && field.Field.RefKind == RefKind.None &&
                field.Instance?.Type?.IsValueType == true && LocalValueStorage(field.Instance),
            IPropertyReferenceOperation property => AutoProperty(property.Property) && property.Instance?.Type?.IsValueType == true &&
                LocalValueStorage(property.Instance),
            _ => false,
        };
        bool LocalMemberUpdate(SyntaxNode mutation)
        {
            if (HasBindingErrors(mutation)) return false;
            IOperation? target = model.GetOperation(mutation) switch {
                ISimpleAssignmentOperation { IsRef: false } operation => operation.Target,
                ICompoundAssignmentOperation operation when operation.OperatorMethod == null &&
                    !operation.InConversion.IsUserDefined && !operation.OutConversion.IsUserDefined => operation.Target,
                IIncrementOrDecrementOperation { OperatorMethod: null } operation => operation.Target,
                ICoalesceAssignmentOperation operation => operation.Target,
                _ => null,
            };
            // A field in a value-type local or a proven local object is separate
            // storage. Custom setters and unproven receivers can still reach a
            // retrieved value and must retain their unresolved effects.
            return target is IFieldReferenceOperation or IPropertyReferenceOperation &&
                (LocalValueStorage(target) || target.Syntax is ExpressionSyntax expression && LocalObjectMember(expression));
        }
        (string Access, string? Operation)? ProjectionAccess(ExpressionSyntax projection)
        {
            if (Mutation(projection) != null) return null;
            var use = Outer(projection);
            if ((use.Parent is RefExpressionSyntax || use.Parent is ArgumentSyntax argument && !argument.RefKindKeyword.IsKind(SyntaxKind.None)) &&
                !LocalValueStorage(model.GetOperation(projection))) return null;
            // A member with its own value is emitted at that member's location.
            // Its former receiver is no longer evidence for the member's source.
            if (HasMemberValue(projection)) return ("read", null);
            if (Symbol(projection) is IPropertySymbol property && !IsValue(property))
            {
                if ((KnownPropertyRead(property, projection) || AutoProperty(property)) && ScalarValue(property.Type)) return ("read", null);
                if (!ValueProjection(property, projection) && !KnownPropertyRead(property, projection) && !AutoProperty(property)) return ("unknown", "call");
            }
            if (Symbol(projection) is IFieldSymbol field && ScalarValue(field.Type) ||
                projection is ElementAccessExpressionSyntax or ElementBindingExpressionSyntax &&
                ScalarValue(model.GetTypeInfo(projection).Type)) return ("read", null);
            return null;
        }
        bool InvalidValueOperation(SyntaxNode node)
        {
            // Validate the expression operations consuming this value, including
            // operators and wrappers. Stop at storage, call arguments, and function
            // boundaries: errors elsewhere must not invalidate an independent read.
            for (var current = node; ;)
            {
                if (HasBindingErrors(current)) return true;
                var parent = current.Parent;
                if (parent is ArgumentSyntax argument && argument.Parent is TupleExpressionSyntax tuple)
                {
                    current = tuple;
                    continue;
                }
                if (parent is not ExpressionSyntax || parent is AnonymousFunctionExpressionSyntax ||
                    parent is AssignmentExpressionSyntax assignment && assignment.Right == current) return false;
                current = parent;
            }
        }
        bool DirectTupleDeconstruction(SyntaxNode node)
        {
            var current = Outer(node);
            while (current.Parent is ArgumentSyntax argument && argument.Parent is TupleExpressionSyntax tuple)
                current = Outer(tuple);
            return current.Parent is AssignmentExpressionSyntax assignment && assignment.Right == current &&
                assignment.Left is TupleExpressionSyntax or DeclarationExpressionSyntax;
        }
        bool ReadContext(SyntaxNode current) => current.Parent switch {
            ReturnStatementSyntax or YieldStatementSyntax or EqualsValueClauseSyntax or ArrowExpressionClauseSyntax => true,
            AnonymousFunctionExpressionSyntax => true,
            ExpressionStatementSyntax => current is InvocationExpressionSyntax,
            AssignmentExpressionSyntax assignment => assignment.Right == current,
            BinaryExpressionSyntax binary => Symbol(binary) is not IMethodSymbol { MethodKind: MethodKind.UserDefinedOperator },
            PrefixUnaryExpressionSyntax unary => Symbol(unary) is not IMethodSymbol { MethodKind: MethodKind.UserDefinedOperator },
            IsPatternExpressionSyntax => true,
            ConditionalExpressionSyntax choice => choice.Condition == current,
            SwitchExpressionSyntax selection => selection.GoverningExpression == current,
            IfStatementSyntax or WhileStatementSyntax or DoStatementSyntax or SwitchStatementSyntax or WhenClauseSyntax => true,
            ForStatementSyntax loop => loop.Condition == current,
            InterpolationSyntax or InterpolationAlignmentClauseSyntax => true,
            ArgumentSyntax argument when argument.Parent is TupleExpressionSyntax => DirectTupleDeconstruction(current),
            _ => false,
        };
        (string Access, string? Operation, bool Conditional) Access(SyntaxNode node)
        {
            var access = RawAccess(node);
            if (access.Operation is "call" or "argument" && node is ExpressionSyntax expression)
            {
                var source = UseSources(expression);
                // Unboxing/projections may consume only a detached member. Do
                // not borrow references from other fields of the containing copy.
                if (source.Relevant && !Contents(source, true).Any(value => value.Shared)) return ("read", null, false);
            }
            return access;
        }
        (string Access, string? Operation, bool Conditional) RawAccess(SyntaxNode node)
        {
            if (InvalidValueOperation(node)) return ("unknown", "unresolved", false);
            // A setter in expression source does not establish a persisted CLM
            // update. Keep its syntax visible, outside workflow write counts.
            var mutation = Mutation(node);
            if (mutation != null && (LocalOnlyUpdate(node, mutation) || LocalMemberUpdate(mutation))) return ("read", null, false);
            if (mutation != null)
                return ("unknown", HasBindingErrors(mutation) ? "unresolved" : mutation switch {
                    AssignmentExpressionSyntax a => a.IsKind(SyntaxKind.SimpleAssignmentExpression) ? "assignment" : "compound-assignment",
                    _ => mutation.IsKind(SyntaxKind.PreIncrementExpression) || mutation.IsKind(SyntaxKind.PostIncrementExpression) ? "increment" : "decrement",
                }, false);
            var current = Outer(node);
            var conditionalOrigin = false;
            for (;;)
            {
                // Check each receiver/projection, not an unrelated error elsewhere
                // in the expression. Error recovery may still bind its inner Value.
                if (HasBindingErrors(current)) return ("unknown", "unresolved", conditionalOrigin);
                if (current is ExpressionSyntax value && model.GetConversion(value).IsUserDefined)
                    return ("unknown", "call", conditionalOrigin);
                if (current != Outer(node) && Mutation(current) is SyntaxNode nestedMutation)
                    return LocalMemberUpdate(nestedMutation) ? ("read", null, conditionalOrigin) :
                        ("unknown", HasBindingErrors(nestedMutation) ? "unresolved" : "mutation", conditionalOrigin);
                if (current.Parent is ArgumentSyntax argument && argument.Parent is not TupleExpressionSyntax || current.Parent is RefExpressionSyntax)
                    return ("unknown", "argument", conditionalOrigin);
                if (current.Parent is InvocationExpressionSyntax call && call.Expression == current)
                    return ("unknown", HasBindingErrors(call) ? "unresolved" : "call", conditionalOrigin);
                var parent = current.Parent;
                // A getter is executable code, not proof that its return value
                // belongs to the receiver. Retain the call at the input location.
                if (parent is ExpressionSyntax projection &&
                    (projection is MemberAccessExpressionSyntax propertyAccess && propertyAccess.Expression == current ||
                     projection is ElementAccessExpressionSyntax indexAccess && indexAccess.Expression == current) &&
                    ProjectionAccess(projection) is { } projectedAccess)
                    return (projectedAccess.Access, projectedAccess.Operation, conditionalOrigin);
                if (parent is ConditionalAccessExpressionSyntax propertyConditional && propertyConditional.Expression == current)
                    foreach (var projected in ReceiverPath(propertyConditional.WhenNotNull))
                    {
                        if (ProjectionAccess(projected) is { } projectedEffect)
                            return (projectedEffect.Access, projectedEffect.Operation, conditionalOrigin);
                        if (projected is InvocationExpressionSyntax) return ("unknown", "call", conditionalOrigin);
                    }
                if (parent is ConditionalAccessExpressionSyntax conditionalCall && conditionalCall.Expression == current && CallsReceiver(conditionalCall.WhenNotNull))
                    return ("unknown", HasBindingErrors(conditionalCall) ? "unresolved" : "call", conditionalOrigin);
                if (parent is CastExpressionSyntax conversion && conversion.Expression == current && !BuiltInCast(conversion))
                    return ("unknown", HasBindingErrors(conversion) ? "unresolved" : "call", conditionalOrigin);
                if (parent is CastExpressionSyntax scalarCast && scalarCast.Expression == current && BuiltInCast(scalarCast) &&
                    model.GetTypeInfo(scalarCast).Type is { IsValueType: true } scalarType && DetachedValue(scalarType))
                    return ("read", null, conditionalOrigin);
                if (parent is BinaryExpressionSyntax scalarAs && scalarAs.IsKind(SyntaxKind.AsExpression) && scalarAs.Left == current &&
                    !HasBindingErrors(scalarAs) && model.GetTypeInfo(scalarAs).Type is { IsValueType: true } asType && DetachedValue(asType))
                    return ("read", null, conditionalOrigin);
                if (parent is ConditionalExpressionSyntax choice && (choice.WhenTrue == current || choice.WhenFalse == current) ||
                    parent is BinaryExpressionSyntax coalescing && coalescing.IsKind(SyntaxKind.CoalesceExpression) ||
                    parent is SwitchExpressionArmSyntax arm && arm.Expression == current)
                {
                    conditionalOrigin = true;
                    current = parent is SwitchExpressionArmSyntax ? parent.Parent! : parent;
                    continue;
                }
                if (parent is ParenthesizedExpressionSyntax ||
                    parent is CheckedExpressionSyntax ||
                    parent is CastExpressionSyntax cast && cast.Expression == current && BuiltInCast(cast) ||
                    parent is BinaryExpressionSyntax asExpression && asExpression.IsKind(SyntaxKind.AsExpression) && asExpression.Left == current ||
                    parent is PostfixUnaryExpressionSyntax suppressed && suppressed.IsKind(SyntaxKind.SuppressNullableWarningExpression) ||
                    parent is MemberAccessExpressionSyntax member && member.Expression == current ||
                    parent is ElementAccessExpressionSyntax element && element.Expression == current ||
                    parent is ConditionalAccessExpressionSyntax conditional && (conditional.Expression == current || conditional.WhenNotNull == current))
                {
                    current = parent;
                    continue;
                }
                if (parent is ExpressionSyntax operation && Symbol(operation) is IMethodSymbol { MethodKind: MethodKind.UserDefinedOperator })
                    return ("unknown", "call", conditionalOrigin);
                return ReadContext(current) ? ("read", null, conditionalOrigin) : ("unknown", "unresolved-use", conditionalOrigin);
            }
        }
        bool IsPathLookup(ExpressionSyntax argument) => lookupArguments.Values.Contains(argument);
        void Add(SyntaxNode location, ExpressionSyntax? argument, string access, string? lookup = null, string? operation = null, bool conditional = false)
        {
            var constant = argument == null ? default : model.GetConstantValue(argument);
            if (!constant.HasValue || constant.Value is not string name || name.Length == 0)
            {
                Issue(location, "dynamic-variable", $"Variable target could not be resolved ({access}).", access);
                return;
            }
            var item = Locate(location); item["value"] = name; item["access"] = access;
            // CLM's getter interprets a variable path; collection indexers use
            // the entire key. Preserve the originating lookup through aliases.
            var pathLookup = argument != null && IsPathLookup(argument);
            item["targetKind"] = pathLookup ? "path" : "key";
            if (pathLookup) lookup = "GetVariableValue";
            if (lookup != null) item["lookup"] = lookup;
            if (operation != null) item["operation"] = operation;
            if (conditional && access == "unknown") item["conditional"] = true;
            refs.Add(item);
        }
        bool addedFunction;
        do
        {
            addedFunction = false;
            foreach (var reference in functionReferences)
                if (ReferencedFunction(reference.Scope) &&
                    (reference.Expression is not (IdentifierNameSyntax or GenericNameSyntax or MemberAccessExpressionSyntax or MemberBindingExpressionSyntax) ||
                     DelegateUsage(reference.Expression, new(SymbolEqualityComparer.Default)) != CallableUse.None))
                    addedFunction |= referencedFunctions.Add(reference.Target!.OriginalDefinition);
        } while (addedFunction);
        var resolvedLookups = new List<InvocationExpressionSyntax>();
        foreach (var call in nodes.OfType<InvocationExpressionSyntax>())
        {
            var callee = Unwrap(call.Expression);
            var bound = Symbol(call) as IMethodSymbol;
            var group = model.GetMemberGroup(callee);
            var direct = bound != null ? IsLookup(bound) : group.Any(IsLookup);
            var delegateInvoke = bound?.MethodKind == MethodKind.DelegateInvoke ||
                group.OfType<IMethodSymbol>().Any(m => m.MethodKind == MethodKind.DelegateInvoke);
            var delegateValue = delegateInvoke ? Receiver(callee) ?? callee : callee;
            var target = direct ? callee : LookupMethod(delegateValue, new(SymbolEqualityComparer.Default));
            if (target == null) continue;
            handledLookups.Add(callee);
            handledLookups.Add(target);
            // A candidate method group identifies an unresolved lookup only.
            // It must never stand in for successful binding of the actual call.
            // CLM fixtures verify positional host calls, not host parameter names.
            // Delegate argument names, in contrast, bind to the real delegate type.
            if (bound == null || HasBindingErrors(call) || HasBindingErrors(target) ||
                hostLookupConflict && IsHost(bound, "Functions", "GetVariableValue") ||
                (direct && call.ArgumentList.Arguments.Any(a => a.NameColon != null)) ||
                call.ArgumentList.Arguments.Count != 1 || call.ArgumentList.Arguments.Any(a => !a.RefKindKeyword.IsKind(SyntaxKind.None)))
            {
                Issue(call, "unresolved-host-call", "The variable lookup call could not be resolved.");
                continue;
            }
            var receiver = Receiver(target);
            if (IsHost(bound, "Functions", "GetVariableValue") && contextReassigned ||
                receiver != null && receiver is not ThisExpressionSyntax and not BaseExpressionSyntax &&
                !Context(receiver, new(SymbolEqualityComparer.Default)))
            {
                Issue(call, "unresolved-host-use", "The context used by this variable lookup could not be resolved.");
                continue;
            }
            // Follow the method's original receiver, including through a delegate.
            // A delegate's name alone does not establish the CLM context it uses.
            lookupArguments[call] = call.ArgumentList.Arguments[0].Expression;
            resolvedLookups.Add(call);
        }
        // Establish every lookup before resolving member snapshots, including
        // lookups that appear later in helper declarations.
        foreach (var call in resolvedLookups)
        {
            var access = Access(call);
            // The getter is a verified read. Retain an unresolved member use on
            // its result without inventing a CLM compilation error.
            var unresolved = access.Operation is "unresolved" or "unresolved-use";
            Add(call.Expression is MemberAccessExpressionSyntax m && m.Expression is ThisExpressionSyntax ? m.Name : call.Expression,
                call.ArgumentList.Arguments[0].Expression, unresolved ? "unknown" : "read", "GetVariableValue",
                unresolved ? access.Operation : null, access.Conditional);
        }
        foreach (var member in nodes.OfType<MemberAccessExpressionSyntax>())
        {
            if (!IsValue(Symbol(member))) continue;
            var index = Handle(member.Expression, new(SymbolEqualityComparer.Default));
            if (index == null) continue;
            consumed.Add(index);
            var access = Access(member);
            Add(member.Expression, index.ArgumentList.Arguments.FirstOrDefault()?.Expression, access.Access,
                Symbol(index)?.ContainingType?.Name, access.Operation, access.Conditional);
        }
        foreach (var index in nodes.OfType<ElementAccessExpressionSyntax>())
        {
            if (consumed.Contains(index) || !Collection(index.Expression, new(SymbolEqualityComparer.Default)) || !BoundIndexer(index)) continue;
            // An indexer returns a handle. Its existence does not establish a
            // value read, and replacing that handle is not a verified CLM write.
            Add(index, index.ArgumentList.Arguments.FirstOrDefault()?.Expression, "unknown");
        }
        foreach (var use in valueUses)
        {
            // Verified host delegate lookups already have the getter's reference.
            if (use is InvocationExpressionSyntax lookupUse && lookupArguments.ContainsKey(lookupUse)) continue;
            // Projected instance fields are already represented at their input
            // receiver. Emitting both nodes would duplicate the same operation.
            if ((Symbol(use) is IFieldSymbol { IsStatic: false } || Symbol(use) is IPropertySymbol auto && AutoProperty(auto)) &&
                ValueReceiver(use) is { } fieldReceiver && RetrievedValues(fieldReceiver, new(SymbolEqualityComparer.Default)).Relevant && !HasMemberValue(use)) continue;
            // Host values and DOM projections already have their receiver's
            // reference. Only stored properties need a separate unresolved use.
            if (Symbol(use) is IPropertySymbol property &&
                (IsValue(property) || PropertyProjection(property, use) || KnownPropertyRead(property, use) ||
                 !HasMemberValue(use) && !MemberSources(use, new(SymbolEqualityComparer.Default)).Relevant)) continue;
            var handle = Handle(use, new(SymbolEqualityComparer.Default));
            if (handle == null)
            {
                var outerUse = AssignmentTarget(use);
                // Rebinding a local or passing it as out does not consume its old
                // object. Resolve subsequent uses from the resulting local state.
                if (outerUse.Parent is AssignmentExpressionSyntax assignment && assignment.Left == outerUse && assignment.IsKind(SyntaxKind.SimpleAssignmentExpression) ||
                    Outer(use).Parent is ArgumentSyntax outArgument && outArgument.RefKindKeyword.IsKind(SyntaxKind.OutKeyword)) continue;
                // A retrieved Value can be a mutable object. A mutation or call
                // through its alias does not prove a write to the CLM variable.
                var access = Access(use);
                if (access.Access == "unknown")
                {
                    // Resolve the input to this use. If the use itself converts
                    // it, the call still consumes the original value; subsequent
                    // aliases of the converted result must stop at that conversion.
                    var sources = Contents(UseSources(use), access.Operation is "argument" or "call").ToArray();
                    if (sources.Any(source => source.Unresolved))
                        Issue(use, "unresolved-value-source", "The source of the value used here could not be resolved.", "unknown");
                    else if (sources.Any(source => source.Indirect) && access.Operation is "unresolved" or "unresolved-use")
                        Issue(use, "unresolved-value-use", "Expression operation could not be resolved.", "unknown");
                    foreach (var origins in sources.SelectMany(source => source.Origins).OrderBy(origin => origin.Argument.SpanStart)
                        .GroupBy(origin => (model.GetConstantValue(origin.Argument).Value, IsPathLookup(origin.Argument))))
                        Add(use, origins.First().Argument, "unknown", operation: access.Operation,
                            conditional: access.Conditional || origins.Any(origin => origin.Conditional));
                }
                continue;
            }
            var outer = Outer(use);
            if (outer.Parent is MemberAccessExpressionSyntax member && member.Expression == outer &&
                IsValue(Symbol(member))) continue;
            Add(use, handle.ArgumentList.Arguments.FirstOrDefault()?.Expression, "unknown");
        }
        // Report actual host objects escaping the supported operations. Never
        // label an arbitrary method with the same spelling as a CLM host call.
        foreach (var expression in nodes.OfType<ExpressionSyntax>())
        {
            if (expression.AncestorsAndSelf().Any(handledLookups.Contains)) continue;
            var symbol = Symbol(expression);
            if (expression is not InvocationExpressionSyntax && IsHost(symbol, "Functions", "GetVariableValue"))
            {
                Issue(expression, "unresolved-host-scope", "The variable context or lookup is not available at this location.", "unknown");
                continue;
            }
            if (expression is IdentifierNameSyntax missing && missing.Identifier.ValueText is "_context" or "GetVariableValue" &&
                symbol == null && HasBindingErrors(expression))
            {
                Issue(expression, "unresolved-host-scope", "The variable context or lookup is not available at this location.", "unknown");
                continue;
            }
            if (expression.Parent is MemberAccessExpressionSyntax nameOwner && nameOwner.Name == expression ||
                expression.Parent is MemberBindingExpressionSyntax bindingOwner && bindingOwner.Name == expression) continue;
            if (expression is not InvocationExpressionSyntax && (IsLookup(symbol) ||
                (expression is IdentifierNameSyntax or MemberAccessExpressionSyntax or MemberBindingExpressionSyntax &&
                model.GetMemberGroup(expression).Any(IsLookup))))
            {
                var storage = expression.Ancestors().OfType<VariableDeclaratorSyntax>().FirstOrDefault();
                if (storage?.Initializer != null && model.GetDeclaredSymbol(storage) is ILocalSymbol delegateLocal &&
                    LookupMethod(storage.Initializer.Value, new(SymbolEqualityComparer.Default)) == expression &&
                    !DelegateIsUsed(delegateLocal, new(SymbolEqualityComparer.Default))) continue;
                Issue(expression, "unresolved-host-use", "Use of this variable lookup method could not be resolved.");
                continue;
            }
            var host = IsHost(symbol, "Functions", "_context") || symbol?.ContainingType?.ToDisplayString() == "DSHost.Context" &&
                symbol.Name is "Variables" or "XmlVariables";
            var alias = symbol is ILocalSymbol &&
                (Context(expression, new(SymbolEqualityComparer.Default)) || Collection(expression, new(SymbolEqualityComparer.Default)));
            if (!host && !alias) continue;
            if (expression.Parent is MemberAccessExpressionSyntax parent && parent.Name == expression) continue;
            var outer = Outer(expression);
            if (handledLookups.Any(lookup => lookup is ExpressionSyntax method && Receiver(method) == outer)) continue;
            if (!contextReassigned && outer.Parent is MemberAccessExpressionSyntax memberUse &&
                (IsHost(Symbol(memberUse), "Context", "Variables") || IsHost(Symbol(memberUse), "Context", "XmlVariables") ||
                 IsHost(Symbol(memberUse), "Context", "GetVariableValue"))) continue;
            if (!contextReassigned && outer.Parent is ElementAccessExpressionSyntax indexUse && consumed.Contains(indexUse)) continue;
            if (!contextReassigned && outer.Parent is ElementAccessExpressionSyntax knownIndex && Collection(knownIndex.Expression, new(SymbolEqualityComparer.Default))) continue;
            if (outer.Parent is EqualsValueClauseSyntax initializer && initializer.Parent is VariableDeclaratorSyntax declaration &&
                model.GetDeclaredSymbol(declaration) is ILocalSymbol local &&
                nodes.OfType<IdentifierNameSyntax>().Any(n => SymbolEqualityComparer.Default.Equals(Symbol(n), local) &&
                    (Context(n, new(SymbolEqualityComparer.Default)) || Collection(n, new(SymbolEqualityComparer.Default))))) continue;
            Issue(expression, "unresolved-host-use", "Access through this context or collection use could not be resolved.");
        }
        foreach (var diagnostic in tree.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error))
        {
            var node = root.FindNode(diagnostic.Location.SourceSpan);
            if (nodes.Contains(node)) Issue(node, "expression-syntax", $"C# syntax error ({diagnostic.Id}); analysis is incomplete.");
        }
        // No source text or Roslyn diagnostic message is returned (either can
        // contain literal secrets). Source coordinates are enough for navigation.
        return new { references = refs.OrderBy(r => r["part"]?.ToString() == "code" ? 0 : 1).ThenBy(r => r["offset"]),
            diagnostics = issues.OrderBy(r => r["part"]?.ToString() == "code" ? 0 : 1).ThenBy(r => r["offset"]) };
    }
}
