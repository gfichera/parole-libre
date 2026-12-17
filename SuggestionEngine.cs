using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Windows.Data.Text;

namespace ParoleLibre;

internal sealed partial class SuggestionEngine(string dataFolder) : IDisposable
{
    internal const int MaximumCandidates = 60;
    internal const int MaximumPhraseSuggestions = 40;
    internal const string WindowsMode = "windows";
    internal const string CamemBertMode = "camembert";
    internal const string DefaultGrammarModel = "1.5b";

    internal sealed record DownloadableModel(string Id, string Name, long Bytes, string Revision, string Sha256)
    {
        internal string FileName => $"qwen2.5-{Id}-instruct-q4_k_m.gguf";
        internal Uri Url => new($"https://huggingface.co/Qwen/Qwen2.5-{Id}-Instruct-GGUF/resolve/{Revision}/{FileName}");
    }
    internal sealed record Prediction(string[] Words, string Engine);
    internal sealed record GrammarResult(string? Replacement, string Status, bool Validated = false);

    private sealed record RunningServer(Process Process, Uri Url, string Key, bool Gpu, bool RequestedGpu);

    private sealed class QwenServer
    {
        internal readonly SemaphoreSlim Gate = new(1, 1);
        internal RunningServer? Running;
        internal Process? Starting;

        internal void Stop()
        {
            var process = Running?.Process ?? Starting;
            Running = null;
            Starting = null;
            if (process is not null) StopProcess(process);
        }
    }

    internal static readonly DownloadableModel[] Models =
    [
        new("0.5b", "Qwen 2.5 · 0,5 B", 491400032, "9217f5db79a29953eb74d5343926648285ec7e67",
            "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"),
        new("1.5b", "Qwen 2.5 · 1,5 B", 1117320736, "91cad51170dc346986eccefdc2dd33a9da36ead9",
            "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e"),
        new(CamemBertMode, "CamemBERTv2", CamemBertFiles.DownloadSize, "", ""),
    ];

    private readonly Lazy<TextPredictionGenerator> prediction = new(() => new("fr-FR"));
    private readonly FrenchSpelling spelling = new();
    private readonly SemaphoreSlim camemBertGate = new(1, 1);
    private readonly Dictionary<string, QwenServer> qwenServers = Models.Where(model => IsGrammarModel(model.Id))
        .ToDictionary(model => model.Id, _ => new QwenServer(), StringComparer.Ordinal);
    private readonly SemaphoreSlim fileGate = new(1, 1);
    private readonly CancellationTokenSource lifetime = new();
    private readonly HttpClient localHttp = new(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromSeconds(30) };
    private readonly string modelDirectory = Path.Combine(dataFolder, "Modeles");
    private readonly CamemBertFiles camemBertFiles = new(Path.Combine(dataFolder, "Modeles"));
    private readonly HashSet<string> validated = new(StringComparer.Ordinal);
    private CamemBertModel? camemBert;
    private string? camemBertDevice;
    private bool camemBertGpuRequested;

    internal string? Device(string id, bool gpu) =>
        id == CamemBertMode ? (camemBertGpuRequested == gpu ? camemBertDevice : null) :
        qwenServers.GetValueOrDefault(id)?.Running is { } running && running.RequestedGpu == gpu
            ? (running.Gpu ? "gpu" : "cpu") : null;

    internal static bool IsGrammarModel(string id) => id is "0.5b" or "1.5b";

    internal string AvailableEngine(string id) =>
        Models.FirstOrDefault(model => model.Id == id && IsDownloaded(model))?.Id ?? WindowsMode;
    internal bool IsDownloaded(DownloadableModel model) => model.Id == CamemBertMode ? camemBertFiles.IsDownloaded :
        new FileInfo(ModelPath(model)) is { Exists: true } file && file.Length == model.Bytes;

    private string ModelPath(DownloadableModel model) => Path.Combine(modelDirectory, model.FileName);

    internal async Task<GrammarResult> CorrectSentenceAsync(string mode, bool gpu, string text,
        HashSet<string> personalWords, Action<string> onStart, CancellationToken token)
    {
        var grammarModel = Models.FirstOrDefault(model => model.Id == mode && IsGrammarModel(model.Id));
        if (grammarModel is null || !IsDownloaded(grammarModel)) return new(null, "model-required");
        onStart(grammarModel.Id);
        string? answer = await ChatAsync(grammarModel, gpu, SentenceCorrection.Instructions, text, 240, 0, token,
            SentenceCorrection.OutputFormat);
        string? checkedText = SentenceCorrection.ReadAnswer(answer);
        return new(SentenceCorrection.Validate(text, checkedText, personalWords), "ready", checkedText?.Trim() == text);
    }

    internal async Task<string?> CorrectWordAsync(string mode, bool gpu, string word, string left, string right,
        Action<string> onStart, CancellationToken token)
    {
        if (!WordCorrection.IsCheckable(word)) return null;
        var choice = Models.FirstOrDefault(model => model.Id == mode);
        if (choice is not null && IsDownloaded(choice))
        {
            try
            {
                onStart(choice.Id);
                if (choice.Id == CamemBertMode)
                {
                    var bert = await GetCamemBertAsync(token);
                    var result = await bert.CorrectWordAsync(gpu, word, left, right, token);
                    RecordCamemBertDevice(bert, gpu, result.Device);
                    return WordCorrection.Validate(word, result.Words.FirstOrDefault());
                }
                string input = JsonSerializer.Serialize(new { avant = left, mot = word, apres = right });
                string? answer = await ChatAsync(choice, gpu, WordCorrection.Instructions, input, 36, 0, token,
                    WordCorrection.OutputFormat);
                return WordCorrection.Validate(word, SentenceCorrection.ReadAnswer(answer, "mot"));
            }
            catch (Exception error) when (!token.IsCancellationRequested && CanFallBackToWindows(error)) { }
        }
        token.ThrowIfCancellationRequested();
        onStart(WindowsMode);
        return spelling.Correction(word);
    }

    internal async Task DownloadAsync(DownloadableModel model, Action<int> progress)
    {
        await fileGate.WaitAsync(lifetime.Token);
        try
        {
            if (model.Id == CamemBertMode)
            {
                await camemBertFiles.DownloadAsync(progress, lifetime.Token);
                validated.Add(camemBertFiles.Weights);
                return;
            }
            string path = ModelPath(model);
            if (IsDownloaded(model) && await VerifiedDownload.HasHashAsync(path, model.Sha256, lifetime.Token))
            {
                validated.Add(path);
                return;
            }
            await VerifiedDownload.SaveAsync(model.Url, path, model.Bytes, model.Sha256, progress, lifetime.Token);
            validated.Add(path);
        }
        finally { fileGate.Release(); }
    }

    internal async Task RemoveAsync(DownloadableModel model)
    {
        var runtime = qwenServers.GetValueOrDefault(model.Id);
        var gate = runtime?.Gate ?? camemBertGate;
        await gate.WaitAsync(lifetime.Token);
        try
        {
            await fileGate.WaitAsync(lifetime.Token);
            try
            {
                if (model.Id == CamemBertMode)
                {
                    await StopCamemBertAsync();
                    camemBertFiles.Remove();
                    validated.Remove(camemBertFiles.Weights);
                    return;
                }
                runtime?.Stop();
                string path = ModelPath(model);
                File.Delete(path);
                validated.Remove(path);
            }
            finally { fileGate.Release(); }
        }
        finally { gate.Release(); }
    }

    internal Task LeaveUnusedModelsAsync(string words, string grammar, Func<bool> isStillSelected)
    {
        var releases = qwenServers.Where(entry => entry.Key != words && entry.Key != grammar)
            .Select(entry => ReleaseUnusedQwenAsync(entry.Value, isStillSelected)).ToList();
        if (words != CamemBertMode) releases.Add(ReleaseUnusedCamemBertAsync(isStillSelected));
        return Task.WhenAll(releases);
    }

    private async Task ReleaseUnusedQwenAsync(QwenServer runtime, Func<bool> isStillSelected)
    {
        await runtime.Gate.WaitAsync(lifetime.Token);
        try
        {
            if (isStillSelected()) runtime.Stop();
        }
        finally { runtime.Gate.Release(); }
    }

    private async Task ReleaseUnusedCamemBertAsync(Func<bool> isStillSelected)
    {
        await camemBertGate.WaitAsync(lifetime.Token);
        try
        {
            if (isStillSelected()) await StopCamemBertAsync();
        }
        finally { camemBertGate.Release(); }
    }

    private async ValueTask StopCamemBertAsync()
    {
        var previous = camemBert;
        camemBert = null;
        camemBertDevice = null;
        if (previous is not null) await previous.DisposeAsync();
    }

    internal static string Spelling(string word) =>
        word.Replace('’', '\'').Normalize(NormalizationForm.FormC).ToLowerInvariant();

    private static string SearchKey(string word) => string.Concat(Spelling(word).Normalize(NormalizationForm.FormD)
        .Where(character => System.Globalization.CharUnicodeInfo.GetUnicodeCategory(character) !=
            System.Globalization.UnicodeCategory.NonSpacingMark));

    internal async Task<Prediction> PredictAsync(string mode, bool gpu, string left, string right, string prefix,
        string[] candidates, HashSet<string> excluded, int phraseCount, Action<string> onStart, CancellationToken token,
        int minimumWordLength = 0)
    {
        var choice = Models.FirstOrDefault(model => model.Id == mode);
        if (choice is not null && IsDownloaded(choice))
        {
            try
            {
                onStart(choice.Id);
                if (choice.Id == CamemBertMode)
                {
                    var bert = await GetCamemBertAsync(token);
                    var bertExcluded = excluded.Select(CamemBertModel.Spelling).ToHashSet(StringComparer.Ordinal);
                    var result = phraseCount == 0
                        ? await bert.RankAsync(gpu, left, right, prefix, candidates, bertExcluded, token, minimumWordLength)
                        : await bert.CompletePhrasesAsync(gpu, left, right, prefix, candidates, bertExcluded, phraseCount, token);
                    RecordCamemBertDevice(bert, gpu, result.Device);
                    if (result.Words.Length != 0) return new(result.Words, choice.Id);
                }
                else
                {
                    var lines = await GenerateAsync(choice, gpu, left, right, prefix, phraseCount, token, minimumWordLength);
                    var accepted = Filter(lines, prefix, excluded, phraseCount, minimumWordLength);
                    if (accepted.Length != 0) return new(accepted, choice.Id);
                }
            }
            catch (Exception error) when (!token.IsCancellationRequested && CanFallBackToWindows(error))
            {
                // Windows prediction remains available when the optional engine cannot start.
            }
        }

        onStart(WindowsMode);
        string[] words = await NativeWordsAsync(left, prefix, candidates, excluded, token, minimumWordLength);
        if (phraseCount == 0) return new(words, WindowsMode);

        // Extend each first candidate with the same Windows predictor.
        var phrases = new List<string>(phraseCount);
        foreach (string first in words.Take(phraseCount))
        {
            var phrase = new List<string> { first };
            for (int position = 1; position < 4; position++)
            {
                var next = await NativeWordsAsync(left + string.Join(' ', phrase) + " ", "", [], excluded, token);
                string? word = next.FirstOrDefault(word => !phrase.Contains(word, StringComparer.OrdinalIgnoreCase));
                if (word is null) break;
                phrase.Add(word);
            }
            if (phrase.Count > 1) phrases.Add(string.Join(' ', phrase) + ".");
        }
        return new([.. phrases], WindowsMode);
    }

    private static bool CanFallBackToWindows(Exception error) =>
        error is HttpRequestException or IOException or InvalidOperationException or OperationCanceledException or
            System.ComponentModel.Win32Exception or Microsoft.ML.OnnxRuntime.OnnxRuntimeException or DllNotFoundException;

    private void RecordCamemBertDevice(CamemBertModel model, bool gpu, CamemBertModel.ComputeDevice device)
    {
        if (!ReferenceEquals(model, camemBert)) return;
        camemBertDevice = device.Mode;
        camemBertGpuRequested = gpu;
    }

    private async Task<CamemBertModel> GetCamemBertAsync(CancellationToken token)
    {
        await camemBertGate.WaitAsync(token);
        try
        {
            if (camemBert is not null) return camemBert;
            await fileGate.WaitAsync(token);
            try
            {
                if (!validated.Contains(camemBertFiles.Weights))
                {
                    await camemBertFiles.VerifyAsync(lifetime.Token);
                    validated.Add(camemBertFiles.Weights);
                }
                token.ThrowIfCancellationRequested();
                camemBertFiles.PrepareGraph();
            }
            finally { fileGate.Release(); }
            return camemBert = new(camemBertFiles.Graph, camemBertFiles.Tokenizer);
        }
        finally { camemBertGate.Release(); }
    }

    private async Task<string[]> NativeWordsAsync(string left, string prefix, string[] candidates, HashSet<string> excluded,
        CancellationToken token, int minimumWordLength = 0)
    {
        var history = WordPattern().Matches(left).Select(match => match.Value).TakeLast(16).ToArray();
        IEnumerable<string> words = [];
        try
        {
            var predictor = prediction.Value;
            if (!predictor.LanguageAvailableButNotInstalled)
                words = await predictor.GetCandidatesAsync(prefix, 48, TextPredictionOptions.None, history).AsTask(token);
        }
        catch (System.Runtime.InteropServices.COMException) { }
        return Filter(words.Concat(candidates), prefix, excluded, 0, minimumWordLength).Take(MaximumCandidates).ToArray();
    }

    internal static bool MeetsMinimumLength(string word, int minimum) =>
        minimum == 0 || word.Normalize(NormalizationForm.FormC).EnumerateRunes().Count() >= minimum;

    private static string[] Filter(IEnumerable<string> lines, string prefix, HashSet<string> excluded, int phraseCount, int minimumWordLength)
    {
        string start = SearchKey(prefix);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var results = new List<string>();
        foreach (string line in lines)
        {
            string trimmed = ListPrefix().Replace(line.Trim(), "").Trim();
            if (trimmed.Length is 0 or > 380 || !SearchKey(trimmed).StartsWith(start, StringComparison.Ordinal)) continue;
            var words = WordPattern().Matches(trimmed).Select(match => match.Value).ToArray();
            if (words.Any(word => word.Length > 48 || excluded.Contains(Spelling(word)))) continue;
            if (phraseCount == 0)
            {
                if (words.Length != 1 || trimmed != words[0] || SearchKey(trimmed) == start ||
                    !MeetsMinimumLength(trimmed, minimumWordLength)) continue;
            }
            else
            {
                if (words.Length < 2) continue;
                trimmed = string.Join(' ', words) + ".";
            }
            if (seen.Add(Spelling(trimmed))) results.Add(trimmed);
            if (phraseCount != 0 && results.Count >= phraseCount) break;
        }
        return [.. results];
    }

    private async Task<string[]> GenerateAsync(DownloadableModel model, bool gpu, string left, string right,
        string prefix, int phrases, CancellationToken token, int minimumWordLength)
    {
        string instruction = phrases == 0
            ? "Propose jusqu’à 12 mots français plausibles au curseur, un seul mot par ligne."
            : $"Propose jusqu’à {phrases} fins de phrase différentes en français, une suite par ligne, de deux à huit mots.";
        if (phrases == 0 && minimumWordLength > 0) instruction += $" Chaque mot compte au moins {minimumWordLength} caractères.";
        string? response = await ChatAsync(model, gpu,
            instruction + " Respecte le début de mot, ne répète pas le contexte. Écris seulement la liste.",
            JsonSerializer.Serialize(new { avant = left, debut = prefix, apres = right }),
            phrases == 0 ? 80 : Math.Min(400, 18 * phrases), 0.25, token);
        return (response ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries);
    }

    private async Task<string?> ChatAsync(DownloadableModel model, bool gpu, string instruction, string input,
        int maxTokens, double temperature, CancellationToken token, object? responseFormat = null)
    {
        var server = await EnsureServerAsync(model, gpu, token);
        token.ThrowIfCancellationRequested();
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(server.Url, "v1/chat/completions"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", server.Key);
        var body = new Dictionary<string, object>
        {
            ["model"] = model.Id,
            ["max_tokens"] = maxTokens,
            ["temperature"] = temperature,
            ["messages"] = new[]
            {
                new { role = "system", content = instruction },
                new { role = "user", content = input },
            },
        };
        if (responseFormat is not null) body["response_format"] = responseFormat;
        request.Content = JsonContent.Create(body);
        using var response = await localHttp.SendAsync(request, token);
        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
        if (!json.RootElement.TryGetProperty("choices", out var choices) || choices.GetArrayLength() == 0 ||
            !choices[0].TryGetProperty("message", out var message) ||
            !message.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.String) return null;
        return content.GetString();
    }

    private async Task<RunningServer> EnsureServerAsync(DownloadableModel model, bool gpu, CancellationToken token)
    {
        var runtime = qwenServers[model.Id];
        // A canceled keystroke leaves an already-starting model available to the next request.
        await runtime.Gate.WaitAsync(token);
        try
        {
            if (runtime.Running is { } running && running.RequestedGpu == gpu && !running.Process.HasExited)
                return running;
            runtime.Stop();
            string path = ModelPath(model);
            await fileGate.WaitAsync(lifetime.Token);
            try
            {
                if (!validated.Contains(path))
                {
                    if (!await VerifiedDownload.HasHashAsync(path, model.Sha256, lifetime.Token))
                        throw new IOException("Empreinte du modèle invalide.");
                    validated.Add(path);
                }
            }
            finally { fileGate.Release(); }

            if (gpu)
            {
                try { return runtime.Running = await StartServerAsync(runtime, path, "vulkan", true, true); }
                catch (Exception error) when (!lifetime.IsCancellationRequested &&
                    error is IOException or InvalidOperationException or OperationCanceledException or System.ComponentModel.Win32Exception)
                { }
            }
            return runtime.Running = await StartServerAsync(runtime, path, "cpu", false, gpu);
        }
        finally { runtime.Gate.Release(); }
    }

    private async Task<RunningServer> StartServerAsync(QwenServer server, string path, string runtime, bool gpu, bool requestedGpu)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(25));
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();

        string executable = Path.Combine(AppContext.BaseDirectory, "llama", runtime, "llama-server.exe");
        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false, CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(executable)!,
        };
        string key = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        string[] arguments = ["--model", path, "--host", "127.0.0.1", "--port", port.ToString(),
            "--api-key", key, "--no-webui", "--no-slots", "--ctx-size", "1024", "--parallel", "1",
            "--n-gpu-layers", gpu ? "99" : "0"];
        foreach (string argument in arguments) start.ArgumentList.Add(argument);
        timeout.Token.ThrowIfCancellationRequested();
        var process = Process.Start(start) ?? throw new IOException("Le moteur local ne démarre pas.");
        server.Starting = process;
        var url = new Uri($"http://127.0.0.1:{port}/");
        try
        {
            while (!process.HasExited)
            {
                try
                {
                    using var response = await localHttp.GetAsync(new Uri(url, "health"), timeout.Token);
                    if (response.IsSuccessStatusCode && !process.HasExited)
                        return new(process, url, key, gpu, requestedGpu);
                }
                catch (HttpRequestException) { }
                await Task.Delay(150, timeout.Token);
            }
            throw new IOException("Le moteur local s’est arrêté au démarrage.");
        }
        catch
        {
            if (ReferenceEquals(server.Starting, process)) StopProcess(process);
            throw;
        }
        finally { server.Starting = null; }
    }

    private static void StopProcess(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
                process.WaitForExit(3000);
            }
        }
        catch (InvalidOperationException) { }
        finally { process.Dispose(); }
    }

    public void Dispose()
    {
        lifetime.Cancel();
        foreach (var runtime in qwenServers.Values) runtime.Stop();
        _ = StopCamemBertAsync();
        localHttp.Dispose();
    }

    [GeneratedRegex(@"[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*")]
    private static partial Regex WordPattern();

    [GeneratedRegex(@"^\s*(?:\d+[.)]\s*|[-*•]\s+)")]
    private static partial Regex ListPrefix();
}
