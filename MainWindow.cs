using System.ComponentModel;
using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ParoleLibre;

internal sealed class MainWindow : Form
{
    private const string AppHost = "parole-libre.test";
    private const string PageUrl = "https://" + AppHost + "/index.html";
    private const string DocumentationUrl = "https://parole-libre-camembert.gaetanof.chatgpt.site/documentation.html";

    private readonly string dataFolder;
    private readonly WebView2 view = new() { Dock = DockStyle.Fill };
    private readonly SuggestionEngine engine;
    private readonly DesktopOptions desktop;
    private CancellationTokenSource? prediction;
    private CancellationTokenSource? phrasePrediction;
    private CancellationTokenSource? grammarPrediction;
    private readonly HashSet<CancellationTokenSource> spellingRequests = [];
    private readonly Dictionary<CancellationTokenSource, string> activeInference = [];
    private string idleEngine = SuggestionEngine.WindowsMode;
    private (Rectangle Bounds, FormWindowState State, FormBorderStyle BorderStyle, bool TopMost)? windowedPlacement;
    private bool useGpu;
    private string engineMode = SuggestionEngine.WindowsMode;
    private string grammarMode = SuggestionEngine.DefaultGrammarModel;
    private int? computeRequestId;
    private bool modelOperation;
    private bool startedUpdates;
    internal DesktopOptions.PreparedUpdate? PendingUpdate { get; private set; }

    private void Post(object message)
    {
        if (!IsDisposed && view.CoreWebView2 is { } browser)
            browser.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }

    internal MainWindow(string dataFolder)
    {
        this.dataFolder = dataFolder;
        engine = new(dataFolder);
        desktop = new(dataFolder);
        Text = "Parole libre";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Width = 1280;
        Height = 880;
        MinimumSize = new Size(480, 420);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        Controls.Add(view);
        Shown += LoadKeyboard;
        KeyPreview = true;
        KeyDown += (_, args) =>
        {
            if (args.KeyCode != Keys.F11) return;
            SetFullScreen(!windowedPlacement.HasValue);
            Post(new { type = "full-screen", enabled = windowedPlacement.HasValue });
            args.Handled = true;
            args.SuppressKeyPress = true;
        };
    }

    private async void LoadKeyboard(object? sender, EventArgs args)
    {
        try
        {
            if (desktop.Current.FullScreen) SetFullScreen(true);
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: dataFolder);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;

            var browser = view.CoreWebView2;
            browser.Settings.AreDevToolsEnabled = false;
            browser.Settings.AreDefaultContextMenusEnabled = false;
            browser.Settings.IsStatusBarEnabled = false;
            browser.Settings.IsGeneralAutofillEnabled = false;
            browser.Settings.IsPasswordAutosaveEnabled = false;
            browser.Settings.IsWebMessageEnabled = true;
            browser.Settings.IsZoomControlEnabled = false;
            browser.SetVirtualHostNameToFolderMapping(AppHost,
                Path.Combine(AppContext.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.Deny);
            browser.NavigationStarting += (_, navigation) => navigation.Cancel = navigation.Uri != PageUrl;
            browser.FrameNavigationStarting += (_, navigation) => navigation.Cancel = true;
            browser.NewWindowRequested += (_, window) => window.Handled = true;
            browser.DownloadStarting += (_, download) => download.Cancel = true;
            browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            browser.WebResourceRequested += (_, request) =>
            {
                if (request.Request.Uri == PageUrl ||
                    request.Request.Uri.StartsWith("data:audio/wav;base64,", StringComparison.Ordinal)) return;
                request.Response = environment.CreateWebResourceResponse(null, 403, "Forbidden", "");
            };
            browser.WebMessageReceived += ReceiveMessage;
            browser.Navigate(PageUrl);
        }
        catch (Exception) when (IsDisposed)
        {
            // The window closed while WebView2 was starting.
        }
        catch (Exception error)
        {
            string message = error is WebView2RuntimeNotFoundException
                ? "Le composant WebView2 est absent. Relance l’installateur de Parole libre."
                : "Impossible d’ouvrir le clavier. Ferme Parole libre et relance-le.";
            MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private async void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (args.Source != PageUrl) return;
        string payload = args.WebMessageAsJson;
        if (payload.Length > 1_000_000) return;
        using var json = JsonDocument.Parse(payload);
        var root = json.RootElement;
        if (!TryReadString(root, "type", 20, out string type)) return;
        if (type == "cancel")
        {
            prediction?.Cancel();
            return;
        }
        if (type == "cancel-phrases")
        {
            phrasePrediction?.Cancel();
            return;
        }
        if (type == "cancel-grammar")
        {
            grammarPrediction?.Cancel();
            return;
        }
        if (type == "cancel-spelling")
        {
            CancelSpelling();
            return;
        }

        if (type == "zoom")
        {
            if (root.TryGetProperty("percent", out var scale) && scale.ValueKind == JsonValueKind.Number &&
                scale.TryGetInt32(out int percent) && percent is >= 50 and <= 200)
                view.ZoomFactor = percent / 100d;
            return;
        }

        if (type == "full-screen")
        {
            if (root.TryGetProperty("enabled", out var value) && value.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                SetFullScreen(value.GetBoolean());
                view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                {
                    type = "full-screen", enabled = windowedPlacement.HasValue,
                }));
            }
            return;
        }

        if (type == "build-info")
        {
            var assembly = typeof(MainWindow).Assembly;
            string? builtAt = assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
                .FirstOrDefault(attribute => attribute.Key == "BuildDateUtc")?.Value;
            view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                type = "build-info", version = assembly.GetName().Version?.ToString(3), builtAt,
                fullScreen = windowedPlacement.HasValue,
            }));
            PostDesktopOptions();
            PostModels();
            PostInferenceState();
            if (desktop.Current.AutomaticUpdates && !startedUpdates)
            {
                startedUpdates = true;
                await desktop.CheckAsync(PostUpdate);
            }
            return;
        }

        if (type == "desktop-option")
        {
            if (!TryReadString(root, "option", 24, out string option) ||
                !root.TryGetProperty("enabled", out var enabled) ||
                enabled.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return;
            try
            {
                bool value = enabled.GetBoolean();
                switch (option)
                {
                    case "start-with-windows": DesktopOptions.StartsWithWindows = value; break;
                    case "start-full-screen": desktop.Save(desktop.Current with { FullScreen = value }); break;
                    case "automatic-updates":
                        desktop.Save(desktop.Current with { AutomaticUpdates = value });
                        if (!value) PostUpdate("");
                        break;
                }
                PostDesktopOptions();
                if (option == "automatic-updates" && value) await desktop.CheckAsync(PostUpdate);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                PostDesktopOptions("Impossible d’enregistrer ce réglage Windows.");
            }
            return;
        }

        if (type == "check-updates")
        {
            await desktop.CheckAsync(PostUpdate);
            return;
        }

        if (type is "model-download" or "model-remove")
        {
            if (TryReadString(root, "model", 12, out string modelId) &&
                SuggestionEngine.Models.FirstOrDefault(model => model.Id == modelId) is { } selected)
                await ManageModelAsync(selected, download: type == "model-download");
            return;
        }

        if (type == "open-documentation")
        {
            try
            {
                Process.Start(new ProcessStartInfo(DocumentationUrl) { UseShellExecute = true })?.Dispose();
            }
            catch (Exception error) when (error is Win32Exception or InvalidOperationException)
            {
                view.CoreWebView2.PostWebMessageAsJson("{\"type\":\"documentation-error\"}");
            }
            return;
        }

        if (!root.TryGetProperty("id", out var identifier) || identifier.ValueKind != JsonValueKind.Number ||
            !identifier.TryGetInt32(out int id))
            return;

        if (type == "spell-check")
        {
            if (TryReadString(root, "word", 64, out var word) &&
                TryReadString(root, "left", 160, out var beforeWord) &&
                TryReadString(root, "right", 96, out var afterWord))
                await CheckSpellingAsync(id, word, beforeWord, afterWord);
            return;
        }
        if (type == "grammar-check")
        {
            if (TryReadString(root, "text", SentenceCorrection.MaximumLength, out string text) &&
                !string.IsNullOrWhiteSpace(text) && TryReadWords(root, "personal", int.MaxValue, out var personal))
                await CheckGrammarAsync(id, text, personal);
            return;
        }

        if (type == "compute")
        {
            if (!TryReadString(root, "mode", 3, out string mode) || mode is not ("cpu" or "gpu") ||
                !TryReadString(root, "model", 12, out string idModel) ||
                (idModel != SuggestionEngine.WindowsMode && !SuggestionEngine.Models.Any(model => model.Id == idModel))) return;
            string grammar = grammarMode;
            if (root.TryGetProperty("grammar", out _) &&
                (!TryReadString(root, "grammar", 12, out grammar) || !SuggestionEngine.IsGrammarModel(grammar))) return;
            bool gpu = mode == "gpu";
            if (useGpu != gpu || engineMode != idModel)
            {
                prediction?.Cancel();
                phrasePrediction?.Cancel();
                CancelSpelling();
                idleEngine = engine.AvailableEngine(idModel);
            }
            if (useGpu != gpu || grammarMode != grammar) grammarPrediction?.Cancel();
            useGpu = gpu;
            engineMode = idModel;
            grammarMode = grammar;
            computeRequestId = id;
            ReplyCompute(id);
            PostInferenceState();
            try { await engine.LeaveUnusedModelsAsync(idModel, grammar, () => computeRequestId == id); }
            catch (OperationCanceledException) { }
            return;
        }

        if (type is not ("rank" or "phrases") ||
            !TryReadString(root, "left", 384, out string left) ||
            !TryReadString(root, "right", 96, out string right) ||
            !TryReadString(root, "prefix", 48, out string prefix) ||
            !TryReadWords(root, "candidates", SuggestionEngine.MaximumCandidates, out var candidates) ||
            !TryReadWords(root, "excluded", int.MaxValue, out var excludedWords))
            return;

        int count = 0;
        bool phrases = type == "phrases";
        if (phrases && (!root.TryGetProperty("count", out var number) || number.ValueKind != JsonValueKind.Number ||
            !number.TryGetInt32(out count) || count is < 1 or > SuggestionEngine.MaximumPhraseSuggestions))
            return;
        int minimumWordLength = 0;
        if (!phrases && root.TryGetProperty("minimumWordLength", out var length) &&
            (length.ValueKind != JsonValueKind.Number || !length.TryGetInt32(out minimumWordLength) ||
                minimumWordLength is < 4 or > 7))
            return;

        using var request = new CancellationTokenSource();
        if (phrases)
        {
            phrasePrediction?.Cancel();
            phrasePrediction = request;
        }
        else
        {
            prediction?.Cancel();
            prediction = request;
        }

        string replyType = phrases ? "phrases" : "ranking";
        int? deviceRequest = computeRequestId;
        try
        {
            var excluded = excludedWords.Select(SuggestionEngine.Spelling).ToHashSet(StringComparer.Ordinal);
            var result = await engine.PredictAsync(engineMode, useGpu, left, right, prefix, candidates, excluded, count,
                mode => StartInference(request, mode), request.Token, minimumWordLength);
            if (!request.IsCancellationRequested)
            {
                idleEngine = result.Engine;
                Reply(replyType, id, result.Words, "ready");
                if (deviceRequest is int requestId && deviceRequest == computeRequestId) ReplyCompute(requestId);
            }
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested) { }
        catch (Exception)
        {
            if (!request.IsCancellationRequested) Reply(replyType, id, [], "unavailable");
        }
        finally
        {
            activeInference.Remove(request);
            PostInferenceState();
            if (ReferenceEquals(prediction, request)) prediction = null;
            if (ReferenceEquals(phrasePrediction, request)) phrasePrediction = null;
        }
    }

    private void CancelSpelling()
    {
        foreach (var request in spellingRequests.ToArray()) request.Cancel();
    }

    private async Task CheckSpellingAsync(int id, string word, string left, string right)
    {
        using var request = new CancellationTokenSource();
        spellingRequests.Add(request);
        try
        {
            string? replacement = await engine.CorrectWordAsync(engineMode, useGpu, word, left, right,
                mode => StartInference(request, mode), request.Token);
            if (!request.IsCancellationRequested)
                Post(new { type = "spelling-result", id, word, replacement });
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested) { }
        catch (Exception)
        {
            if (!request.IsCancellationRequested) Post(new { type = "spelling-result", id, word });
        }
        finally
        {
            spellingRequests.Remove(request);
            activeInference.Remove(request);
            PostInferenceState();
            if (!request.IsCancellationRequested && computeRequestId is int computeId) ReplyCompute(computeId);
        }
    }

    private async Task CheckGrammarAsync(int id, string text, string[] personal)
    {
        grammarPrediction?.Cancel();
        using var request = new CancellationTokenSource();
        grammarPrediction = request;
        try
        {
            var protectedWords = personal.Select(SuggestionEngine.Spelling).ToHashSet(StringComparer.Ordinal);
            var result = await engine.CorrectSentenceAsync(grammarMode, useGpu, text, protectedWords,
                mode => StartInference(request, mode), request.Token);
            if (!request.IsCancellationRequested)
                Post(new { type = "grammar-result", id, replacement = result.Replacement, status = result.Status,
                    validated = result.Validated });
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested) { }
        catch (Exception)
        {
            if (!request.IsCancellationRequested)
                Post(new { type = "grammar-result", id, status = "unavailable" });
        }
        finally
        {
            activeInference.Remove(request);
            PostInferenceState();
            if (!request.IsCancellationRequested && computeRequestId is int computeId) ReplyCompute(computeId);
            if (ReferenceEquals(grammarPrediction, request)) grammarPrediction = null;
        }
    }

    private void PostDesktopOptions(string? error = null)
    {
        bool enabled;
        try { enabled = DesktopOptions.StartsWithWindows; }
        catch (Exception issue) when (issue is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            enabled = false;
            error ??= "Impossible de lire le démarrage automatique.";
        }
        Post(new { type = "desktop-options", startWithWindows = enabled,
            fullScreen = desktop.Current.FullScreen, automaticUpdates = desktop.Current.AutomaticUpdates, error });
    }

    private void PostUpdate(string status) => Post(new { type = "update-status", status });

    private void StartInference(CancellationTokenSource request, string mode)
    {
        if (request.IsCancellationRequested) return;
        activeInference[request] = mode;
        PostInferenceState();
    }

    private void PostInferenceState()
    {
        var active = activeInference.Where(entry => !entry.Key.IsCancellationRequested)
            .Select(entry => entry.Value).Distinct().ToArray();
        var names = (active.Length == 0 ? new[] { idleEngine } : active)
            .Select(mode => SuggestionEngine.Models.FirstOrDefault(model => model.Id == mode)?.Name ?? "Prédiction Windows");
        Post(new { type = "inference-status", name = string.Join(" + ", names), active = active.Length != 0 });
    }

    private void PostModels(string? status = null) => Post(new
    {
        type = "models", busy = modelOperation, status,
        models = SuggestionEngine.Models.Select(model => new { id = model.Id, name = model.Name,
            bytes = model.Bytes, downloaded = engine.IsDownloaded(model), grammar = SuggestionEngine.IsGrammarModel(model.Id)
        }).ToArray(),
    });

    private async Task ManageModelAsync(SuggestionEngine.DownloadableModel model, bool download)
    {
        if (modelOperation) return;
        modelOperation = true;
        string status = download ? "Téléchargement du modèle…" : "Effacement du modèle…";
        PostModels(status);
        try
        {
            if (download)
                await engine.DownloadAsync(model, percent => Post(new { type = "model-progress", percent }));
            else
            {
                if (model.Id == engineMode)
                {
                    prediction?.Cancel();
                    phrasePrediction?.Cancel();
                    CancelSpelling();
                }
                if (model.Id == grammarMode) grammarPrediction?.Cancel();
                await engine.RemoveAsync(model);
            }
            status = download ? "Modèle téléchargé et vérifié." : "Modèle effacé.";
        }
        catch (OperationCanceledException) { return; }
        catch (Exception)
        {
            status = download ? "Le téléchargement a échoué. Réessaie." : "Impossible d’effacer le modèle.";
        }
        finally
        {
            modelOperation = false;
            PostModels(status);
        }
    }

    private void SetFullScreen(bool enabled)
    {
        if (enabled == windowedPlacement.HasValue) return;

        if (enabled)
        {
            Rectangle screenBounds = Screen.FromHandle(Handle).Bounds;
            Rectangle windowBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            windowedPlacement = (windowBounds, WindowState, FormBorderStyle, TopMost);
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screenBounds;
            TopMost = true;
        }
        else if (windowedPlacement is { } placement)
        {
            windowedPlacement = null;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = placement.BorderStyle;
            Bounds = placement.Bounds;
            WindowState = placement.State;
            TopMost = placement.TopMost;
        }
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        if (windowedPlacement.HasValue) TopMost = true;
    }

    protected override void OnDeactivate(EventArgs e)
    {
        if (windowedPlacement is { } placement) TopMost = placement.TopMost;
        base.OnDeactivate(e);
    }

    private void ReplyCompute(int id) => Post(new
    {
        type = "compute-status", id, active = engine.Device(engineMode, useGpu),
        grammarActive = engine.Device(grammarMode, useGpu),
    });

    private void Reply(string type, int id, string[] words, string status) => Post(new { type, id, words, status });

    private static bool TryReadWords(JsonElement root, string name, int maximumCount, out string[] words)
    {
        words = [];
        if (!root.TryGetProperty(name, out var entries) || entries.ValueKind != JsonValueKind.Array ||
            entries.GetArrayLength() > maximumCount)
            return false;
        var result = new string[entries.GetArrayLength()];
        int index = 0;
        foreach (var entry in entries.EnumerateArray())
        {
            if (entry.ValueKind != JsonValueKind.String || entry.GetString() is not { Length: > 0 and <= 48 } word)
                return false;
            result[index++] = word;
        }
        words = result;
        return true;
    }

    private static bool TryReadString(JsonElement root, string name, int maximumLength, out string value)
    {
        value = "";
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty(name, out var property) ||
            property.ValueKind != JsonValueKind.String)
            return false;
        value = property.GetString()!;
        return value.Length <= maximumLength;
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        prediction?.Cancel();
        phrasePrediction?.Cancel();
        grammarPrediction?.Cancel();
        CancelSpelling();
        if (e.CloseReason == CloseReason.UserClosing && desktop.Current.AutomaticUpdates)
            PendingUpdate = desktop.PendingUpdate;
        engine.Dispose();
        desktop.Dispose();
        base.OnFormClosed(e);
    }
}
