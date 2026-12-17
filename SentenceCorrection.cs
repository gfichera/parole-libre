using System.Text.Json;
using System.Text.RegularExpressions;

namespace ParoleLibre;

internal static partial class SentenceCorrection
{
    internal const int MaximumLength = 384;
    internal const string Instructions = """
        Corrige l’orthographe et la grammaire de la phrase en français. Préserve le sens, le temps du verbe, les nombres et chaque mot commençant déjà par une majuscule. Corrige tous les problèmes ensemble, y compris les homophones et les terminaisons. Si « et » est en fait un auxiliaire avant un participe, écris « est » et accorde le participe au passé composé. Les noms de fêtes prennent une majuscule. Réponds avec la phrase dans le champ JSON « phrase », sans explication.
        Le père noël et rentrez tard. → {"phrase":"Le père Noël est rentré tard."}
        Le garçon et tombez malade. → {"phrase":"Le garçon est tombé malade."}
        Les filles son arrivez à noël. → {"phrase":"Les filles sont arrivées à Noël."}
        Paul et Marie sont arrivés. → {"phrase":"Paul et Marie sont arrivés."}
        """;

    internal static readonly object OutputFormat = FormatFor("phrase");

    internal static object FormatFor(string field) => new
    {
        type = "json_object",
        schema = new
        {
            type = "object",
            properties = new Dictionary<string, object> { [field] = new { type = "string" } },
            required = new[] { field },
            additionalProperties = false,
        },
    };

    internal static string? ReadAnswer(string? answer, string field = "phrase")
    {
        if (string.IsNullOrWhiteSpace(answer)) return null;
        try
        {
            using var json = JsonDocument.Parse(answer);
            return json.RootElement.ValueKind == JsonValueKind.Object &&
                json.RootElement.TryGetProperty(field, out var text) &&
                text.ValueKind == JsonValueKind.String ? text.GetString() : null;
        }
        catch (JsonException) { return null; }
    }

    internal static string? Validate(string original, string? answer, HashSet<string> personalWords)
    {
        string proposed = answer?.Trim() ?? "";
        if (proposed.Length is 0 or > MaximumLength || proposed == original ||
            proposed.Any(char.IsControl) || Math.Abs(original.Length - proposed.Length) > 24)
            return null;

        string[] source = Tokens().Matches(original).Select(match => match.Value).ToArray();
        string[] target = Tokens().Matches(proposed).Select(match => match.Value).ToArray();
        // Keep the corrector focused on small edits to the sentence.
        int budget = Math.Clamp(source.Length / 3, 3, 7);
        if (Math.Abs(source.Length - target.Length) > budget) return null;

        int impossible = source.Length + target.Length + 1;
        var costs = new int[target.Length + 1];
        for (int j = 0; j < costs.Length; j++) costs[j] = j;
        foreach (string word in source)
        {
            bool protectedWord = StartsWithCapital(word) || word.Any(char.IsDigit) ||
                personalWords.Contains(SuggestionEngine.Spelling(word));
            int previous = costs[0];
            costs[0] += protectedWord ? impossible : 1;
            for (int j = 1; j < costs.Length; j++)
            {
                int above = costs[j];
                int change = word == target[j - 1] ? 0 : protectedWord ? impossible : 1;
                int deletion = above + (protectedWord ? impossible : 1);
                costs[j] = Math.Min(previous + change, Math.Min(costs[j - 1] + 1, deletion));
                previous = above;
            }
        }
        return costs[^1] <= budget ? proposed : null;
    }

    private static bool StartsWithCapital(string word) =>
        char.GetUnicodeCategory(word, 0) is System.Globalization.UnicodeCategory.UppercaseLetter or
            System.Globalization.UnicodeCategory.TitlecaseLetter;

    [GeneratedRegex(@"[\p{L}\p{M}\p{N}]+(?:[’'\-][\p{L}\p{M}\p{N}]+)*|[^\s]")]
    private static partial Regex Tokens();
}
