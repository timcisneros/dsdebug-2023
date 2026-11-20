using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

// Fold compiler constants only. No expression is compiled to executable code,
// and no user method, conversion operator, property getter or selector is run.
internal sealed class ConstantExpressionEvaluator(CSharpCompilation compilation, SemanticModel model)
{
    internal sealed record Constant(object? Value, ITypeSymbol? Type)
    {
        public ExpressionSyntax Syntax()
        {
            var literal = Value switch {
                null => SyntaxFactory.LiteralExpression(SyntaxKind.NullLiteralExpression),
                bool value => SyntaxFactory.LiteralExpression(value ? SyntaxKind.TrueLiteralExpression : SyntaxKind.FalseLiteralExpression),
                string value => SyntaxFactory.LiteralExpression(SyntaxKind.StringLiteralExpression, SyntaxFactory.Literal(value)),
                char value => SyntaxFactory.LiteralExpression(SyntaxKind.CharacterLiteralExpression, SyntaxFactory.Literal(value)),
                byte value => Number(SyntaxFactory.Literal((int)value)),
                sbyte value => Number(SyntaxFactory.Literal((int)value)),
                short value => Number(SyntaxFactory.Literal((int)value)),
                ushort value => Number(SyntaxFactory.Literal((int)value)),
                int value => Number(SyntaxFactory.Literal(value)),
                uint value => Number(SyntaxFactory.Literal(value)),
                long value => Number(SyntaxFactory.Literal(value)),
                ulong value => Number(SyntaxFactory.Literal(value)),
                float value => Number(SyntaxFactory.Literal(value)),
                double value => Number(SyntaxFactory.Literal(value)),
                decimal value => Number(SyntaxFactory.Literal(value)),
                _ => throw new InvalidOperationException("Not a compiler constant."),
            };
            return Type == null ? literal : SyntaxFactory.CastExpression(
                SyntaxFactory.ParseTypeName(Type.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat)),
                SyntaxFactory.ParenthesizedExpression(literal));
        }

        private static LiteralExpressionSyntax Number(SyntaxToken token) => SyntaxFactory.LiteralExpression(SyntaxKind.NumericLiteralExpression, token);
        public string Key => Syntax().ToFullString();
    }

    private readonly Dictionary<(ExpressionSyntax Anchor, string Expression), Constant?> cache = [];

    public bool CheckedAt(SyntaxNode node)
    {
        foreach (var ancestor in node.AncestorsAndSelf())
        {
            if (ancestor is CheckedExpressionSyntax expression) return expression.IsKind(SyntaxKind.CheckedExpression);
            if (ancestor is CheckedStatementSyntax statement) return statement.IsKind(SyntaxKind.CheckedStatement);
        }
        return compilation.Options.CheckOverflow;
    }

    public Constant? Evaluate(ExpressionSyntax expression, Func<ISymbol, Constant?> resolve)
    {
        var known = model.GetConstantValue(expression);
        if (known.HasValue) return new(known.Value, model.GetTypeInfo(expression).Type);
        var substitution = new Substitution(model, resolve);
        var rewritten = substitution.Visit(expression) as ExpressionSyntax;
        // Substituted runtime arithmetic follows the original checked context;
        // it must not acquire the default overflow checks of a C# constant.
        return !substitution.Changed || rewritten == null ? null : Fold(expression,
            SyntaxFactory.CheckedExpression(CheckedAt(expression) ? SyntaxKind.CheckedExpression : SyntaxKind.UncheckedExpression,
                SyntaxFactory.ParenthesizedExpression(rewritten)));
    }

    public Constant? Convert(Constant value, ITypeSymbol? type, ExpressionSyntax anchor, bool isChecked)
    {
        if (type == null || SymbolEqualityComparer.Default.Equals(type, value.Type)) return value;
        if (type.TypeKind == TypeKind.Error) return null;
        var converted = SyntaxFactory.CastExpression(SyntaxFactory.ParseTypeName(type.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat)),
            SyntaxFactory.ParenthesizedExpression(value.Syntax()));
        return Fold(anchor, SyntaxFactory.CheckedExpression(isChecked ? SyntaxKind.CheckedExpression : SyntaxKind.UncheckedExpression, converted));
    }

    private Constant? Fold(ExpressionSyntax anchor, ExpressionSyntax expression)
    {
        var key = (anchor, expression.ToFullString());
        if (cache.TryGetValue(key, out var cached)) return cached;
        var annotation = new SyntaxAnnotation();
        var rewritten = model.SyntaxTree.GetRoot().ReplaceNode(anchor, expression.WithAdditionalAnnotations(annotation));
        var tree = model.SyntaxTree.WithRootAndOptions(rewritten, model.SyntaxTree.Options);
        var foldedModel = compilation.ReplaceSyntaxTree(model.SyntaxTree, tree).GetSemanticModel(tree);
        var target = (ExpressionSyntax)tree.GetRoot().GetAnnotatedNodes(annotation).Single();
        var constant = foldedModel.GetConstantValue(target);
        return cache[key] = constant.HasValue ? new(constant.Value, foldedModel.GetTypeInfo(target).Type) : null;
    }

    private sealed class Substitution(SemanticModel model, Func<ISymbol, Constant?> resolve) : CSharpSyntaxRewriter
    {
        public bool Changed { get; private set; }
        private static ExpressionSyntax Typed(ExpressionSyntax expression, ITypeSymbol? type) => type == null ? expression :
            SyntaxFactory.CastExpression(SyntaxFactory.ParseTypeName(type.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat)),
                SyntaxFactory.ParenthesizedExpression(expression));

        public override SyntaxNode? VisitBinaryExpression(BinaryExpressionSyntax node)
        {
            if (model.GetOperation(node) is not IBinaryOperation operation) return base.VisitBinaryExpression(node);
            if (operation.OperatorMethod != null) return node;
            // Preserve the original numeric promotions. Rebinding int + uint
            // after substitution can otherwise choose uint instead of long
            // because the new int operand is a nonnegative constant.
            return node.WithLeft(Typed((ExpressionSyntax)Visit(node.Left)!, operation.LeftOperand.Type))
                .WithRight(Typed((ExpressionSyntax)Visit(node.Right)!, operation.RightOperand.Type));
        }

        public override SyntaxNode? VisitPrefixUnaryExpression(PrefixUnaryExpressionSyntax node)
        {
            if (model.GetOperation(node) is not IUnaryOperation operation) return base.VisitPrefixUnaryExpression(node);
            if (operation.OperatorMethod != null) return node;
            return node.WithOperand(Typed((ExpressionSyntax)Visit(node.Operand)!, operation.Operand.Type));
        }

        public override SyntaxNode? VisitIdentifierName(IdentifierNameSyntax node)
        {
            if (model.GetSymbolInfo(node).Symbol is ILocalSymbol or IParameterSymbol &&
                resolve(model.GetSymbolInfo(node).Symbol!) is { } constant)
            {
                Changed = true;
                return constant.Syntax().WithTriviaFrom(node);
            }
            return base.VisitIdentifierName(node);
        }
    }
}
