using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text.RegularExpressions;

namespace ParoleLibre;

internal sealed partial class FrenchSpelling
{
    private static readonly Guid FactoryClsid = new("7ab36653-1796-484b-bdfa-e74f1db7c1dc");
    private readonly Lazy<ISpellChecker?> checker = new(CreateChecker);

    internal string? Correction(string word)
    {
        if (!LowercaseWord().IsMatch(word)) return null;
        try
        {
            if (checker.Value is not { } speller) return null;
            var errors = speller.Check(word);
            try
            {
                if (errors.Next(out var error) != 0 || error is null) return null;
                try
                {
                    if (error.StartIndex != 0 || error.Length != word.Length) return null;
                    string? replacement = error.Action switch
                    {
                        CorrectiveAction.Replace => error.Replacement,
                        CorrectiveAction.GetSuggestions => FirstSuggestion(speller, word),
                        _ => null,
                    };
                    return replacement is not null && replacement != word && LowercaseWord().IsMatch(replacement)
                        ? replacement : null;
                }
                finally { Marshal.ReleaseComObject(error); }
            }
            finally { Marshal.ReleaseComObject(errors); }
        }
        catch (COMException) { return null; }
    }

    private static ISpellChecker? CreateChecker()
    {
        var type = Type.GetTypeFromCLSID(FactoryClsid);
        if (type is null || Activator.CreateInstance(type) is not ISpellCheckerFactory factory) return null;
        try { return factory.IsSupported("fr-FR") ? factory.CreateSpellChecker("fr-FR") : null; }
        finally { Marshal.ReleaseComObject(factory); }
    }

    private static string? FirstSuggestion(ISpellChecker speller, string word)
    {
        var suggestions = speller.Suggest(word);
        try
        {
            var first = new string[1];
            return suggestions.Next(1, first, IntPtr.Zero) == 0 ? first[0] : null;
        }
        finally { Marshal.ReleaseComObject(suggestions); }
    }

    [GeneratedRegex(@"\A\p{Ll}[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*\z")]
    private static partial Regex LowercaseWord();

    private enum CorrectiveAction { None, GetSuggestions, Replace, Delete }

    [ComImport, Guid("8e018a9d-2415-4677-bf08-794ea61f94bb"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISpellCheckerFactory
    {
        IEnumString SupportedLanguages { get; }
        [return: MarshalAs(UnmanagedType.Bool)]
        bool IsSupported([MarshalAs(UnmanagedType.LPWStr)] string language);
        ISpellChecker CreateSpellChecker([MarshalAs(UnmanagedType.LPWStr)] string language);
    }

    [ComImport, Guid("b6fd0b71-e2bc-4653-8d05-f197e412770b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISpellChecker
    {
        string LanguageTag { [return: MarshalAs(UnmanagedType.LPWStr)] get; }
        IEnumSpellingError Check([MarshalAs(UnmanagedType.LPWStr)] string word);
        IEnumString Suggest([MarshalAs(UnmanagedType.LPWStr)] string word);
    }

    [ComImport, Guid("803e3bd4-2828-4410-8290-418d1d73c762"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IEnumSpellingError
    {
        [PreserveSig] int Next([MarshalAs(UnmanagedType.Interface)] out ISpellingError? error);
    }

    [ComImport, Guid("b7c82d61-fbe8-4b47-9b27-6c0d2e0de0a3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISpellingError
    {
        uint StartIndex { get; }
        uint Length { get; }
        CorrectiveAction Action { get; }
        string Replacement { [return: MarshalAs(UnmanagedType.LPWStr)] get; }
    }
}
