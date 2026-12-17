using System.Text.RegularExpressions;

namespace ParoleLibre;

internal static partial class WordCorrection
{
    internal const string Instructions = """
        Corrige seulement le mot français « mot » si son orthographe est erronée. Le texte « avant » et « apres » donne le contexte. Si le mot existe et peut convenir, recopie-le. Garde le sens et la casse. Réponds avec un seul mot dans le champ JSON « mot ».
        {"avant":"je te dis ","mot":"bonjor","apres":" ce matin"} → {"mot":"bonjour"}
        {"avant":"il est ","mot":"fatigué","apres":" ce matin"} → {"mot":"fatigué"}
        """;

    internal static readonly object OutputFormat = SentenceCorrection.FormatFor("mot");

    internal static bool IsCheckable(string word) => word.Length <= 64 && LowercaseWord().IsMatch(word);

    internal static string? Validate(string word, string? candidate)
    {
        if (candidate is null || !IsCheckable(candidate)) return null;
        string original = SuggestionEngine.Spelling(word);
        string corrected = SuggestionEngine.Spelling(candidate);
        return corrected != original && IsClose(original, corrected) ? candidate : null;
    }

    internal static bool IsClose(string original, string candidate)
    {
        int limit = original.Length < 5 ? 1 : 2;
        if (Math.Abs(original.Length - candidate.Length) > limit) return false;
        Span<int> costs = stackalloc int[candidate.Length + 1];
        for (int j = 0; j < costs.Length; j++) costs[j] = j;
        foreach (char character in original)
        {
            int previous = costs[0]++;
            for (int j = 1; j < costs.Length; j++)
            {
                int above = costs[j];
                int substitution = previous + (character == candidate[j - 1] ? 0 : 1);
                costs[j] = Math.Min(substitution, 1 + Math.Min(above, costs[j - 1]));
                previous = above;
            }
        }
        return costs[^1] <= limit;
    }

    [GeneratedRegex(@"\A\p{Ll}[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*\z")]
    private static partial Regex LowercaseWord();
}
