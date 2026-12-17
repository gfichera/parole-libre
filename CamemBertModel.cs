using Microsoft.ML.OnnxRuntime;
using Microsoft.Win32;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Tokenizers.DotNet;

namespace ParoleLibre;

internal sealed class CamemBertModel(string weights, string tokenizerFile) : IAsyncDisposable
{
    internal const int MaximumCandidates = 26;
    internal const int MaximumPhraseSuggestions = 40;
    private const int MaximumPhraseWords = 8;
    private const int PhraseBranches = 4;
    private const double EndingScoreMargin = 1.5;
    private const int PaddingId = 0;
    private const int StartId = 1;
    private const int EndId = 2;
    private const int MaskId = 4;
    private const int MaxLeftTokens = 96;
    private const int MaxRightTokens = 32;
    private const int BatchSize = 6;
    private static readonly HashSet<string> NeedsFollowingWord =
        new(["à", "au", "aux", "dans", "de", "des", "du", "la", "le", "les"], StringComparer.OrdinalIgnoreCase);

    internal sealed record ComputeDevice(string Mode, string Name);
    internal sealed record Ranking(string[] Words, ComputeDevice Device);
    private sealed record Engine(InferenceSession Session, ComputeDevice Device);
    private sealed record MaskedPrefix(int[] Pieces, Dictionary<int, double> Scores);
    private sealed record VocabularyWord(string Word, string Spelling, string Key, int Id);
    private sealed record Candidate(string Word, double Score);
    private sealed record PhrasePath(string[] Words, double Score);

    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly CancellationTokenSource shutdown = new();
    private Tokenizer? tokenizer;
    private VocabularyWord[]? vocabulary;
    private Engine? engine;
    private bool requestedGpu;

    internal Task<Ranking> RankAsync(bool useGpu, string left, string right, string prefix, string[] candidates,
        HashSet<string> excluded, CancellationToken cancellation, int minimumWordLength = 0) =>
        WithEngineAsync(useGpu, (session, device) =>
        {
            int[] before = Encode(left).TakeLast(MaxLeftTokens).ToArray();
            int[] after = Encode(right).Take(MaxRightTokens).ToArray();
            float[] logits = Predict(session, before, after, [[]], cancellation)[0];
            var words = SuggestedWords(logits, prefix, excluded)
                .Where(word => SuggestionEngine.MeetsMinimumLength(word, minimumWordLength)).Take(MaximumCandidates)
                .Concat(candidates.Where(word => SuggestionEngine.MeetsMinimumLength(word, minimumWordLength)))
                .Distinct(StringComparer.Ordinal).ToArray();
            return new Ranking(Score(session, before, after, logits, words, cancellation)
                .Select(candidate => candidate.Word).ToArray(), device);
        }, cancellation);

    internal Task<Ranking> CorrectWordAsync(bool useGpu, string word, string left, string right,
        CancellationToken cancellation) =>
        WithEngineAsync(useGpu, (session, device) =>
        {
            vocabulary ??= ReadVocabulary();
            string original = Spelling(word);
            if (vocabulary.Any(candidate => candidate.Spelling == original)) return new Ranking([], device);

            int[] before = Encode(left).TakeLast(MaxLeftTokens).ToArray();
            int[] after = Encode(right).Take(MaxRightTokens).ToArray();
            float[] logits = Predict(session, before, after, [[]], cancellation)[0];
            var alternatives = vocabulary.Where(candidate => WordCorrection.IsCheckable(candidate.Word) &&
                    WordCorrection.IsClose(original, candidate.Spelling))
                .OrderByDescending(candidate => logits[candidate.Id]).Take(8).Select(candidate => candidate.Word)
                .Append(word).ToArray();
            var scores = Score(session, before, after, logits, alternatives, cancellation);
            var best = scores[0];
            double originalScore = scores.First(candidate => candidate.Word == word).Score;
            return new Ranking(best.Word != word && best.Score > originalScore + 1 ? [best.Word] : [], device);
        }, cancellation);

    internal Task<Ranking> CompletePhrasesAsync(bool useGpu, string left, string right, string prefix, string[] candidates,
        HashSet<string> excluded, int count, CancellationToken cancellation) =>
        WithEngineAsync(useGpu, (session, device) =>
        {
            int width = Math.Clamp(count, 6, 32);
            int[] before = Encode(left).TakeLast(MaxLeftTokens).ToArray();
            int[] after = Encode(right).Take(MaxRightTokens).ToArray();
            float[] opening = Predict(session, before, after, [[]], cancellation)[0];
            var starters = SuggestedWords(opening, prefix, excluded, includeExact: true).Take(Math.Min(width, 12))
                .Concat(candidates).DistinctBy(Spelling).ToArray();
            var beam = Score(session, before, after, opening, starters, cancellation)
                .Take(Math.Min(width, 12)).Select(candidate => new PhrasePath([candidate.Word], candidate.Score)).ToArray();
            if (beam.Length == 0) return new Ranking([], device);

            var punctuation = new[] { ".", " ?", " !", "…" }
                .Select(mark => (Text: mark, Tokens: Encode(mark.TrimStart())))
                .Where(mark => mark.Tokens.Length == 1).ToArray();
            var finished = new Dictionary<string, Candidate>(StringComparer.OrdinalIgnoreCase);
            int lastDepth = MaximumPhraseWords;
            for (int depth = 1; depth <= lastDepth && beam.Length > 0; depth++)
            {
                var next = new List<PhrasePath>(beam.Length * PhraseBranches);
                foreach (var group in beam.Chunk(BatchSize))
                {
                    var contexts = group.Select(path =>
                        Encode(left + string.Join(" ", path.Words) + " ").TakeLast(MaxLeftTokens).ToArray()).ToArray();
                    var predictions = Predict(session, [], after, contexts, cancellation);
                    for (int row = 0; row < group.Length; row++)
                    {
                        var path = group[row];
                        var logits = predictions[row];
                        float bestLogit = logits.Max();
                        double normalization = LogNormalizer(logits, bestLogit);
                        if (punctuation.Length > 0 && !NeedsFollowingWord.Contains(path.Words[^1]))
                        {
                            var ending = punctuation.MaxBy(mark => logits[mark.Tokens[0]]);
                            float endingLogit = logits[ending.Tokens[0]];
                            // End this branch only when the model considers punctuation plausible here.
                            if (endingLogit >= bestLogit - EndingScoreMargin)
                            {
                                string phrase = string.Join(" ", path.Words) + ending.Text;
                                double score = (path.Score + endingLogit - normalization) / Math.Sqrt(depth + 1);
                                finished[phrase] = new Candidate(phrase, score);
                            }
                        }
                        if (depth == lastDepth) continue;

                        foreach (var word in RankedVocabulary(logits, "", excluded)
                            .DistinctBy(word => word.Spelling)
                            .Where(word => !RepeatsThreeWords(path.Words, word.Spelling)).Take(PhraseBranches))
                            next.Add(new PhrasePath([..path.Words, word.Word], path.Score + logits[word.Id] - normalization));
                    }
                }
                // Once the list is filled, score one more level for stronger longer alternatives.
                if (finished.Count >= count) lastDepth = Math.Min(lastDepth, depth + 1);
                beam = next.OrderByDescending(path => path.Score).Take(width).ToArray();
            }
            return new Ranking(finished.Values.OrderByDescending(candidate => candidate.Score)
                .Take(count).Select(candidate => candidate.Word).ToArray(), device);
        }, cancellation);

    private static bool RepeatsThreeWords(string[] words, string next)
    {
        if (words.Length < 4) return false;
        string first = Spelling(words[^2]);
        string second = Spelling(words[^1]);
        for (int index = 0; index + 2 < words.Length; index++)
        {
            if (Spelling(words[index]) == first && Spelling(words[index + 1]) == second &&
                Spelling(words[index + 2]) == next) return true;
        }
        return false;
    }

    private async Task<T> WithEngineAsync<T>(bool useGpu, Func<InferenceSession, ComputeDevice, T> action,
        CancellationToken cancellation)
    {
        using var request = CancellationTokenSource.CreateLinkedTokenSource(cancellation, shutdown.Token);
        await gate.WaitAsync(request.Token).ConfigureAwait(false);
        try
        {
            return await Task.Run(() =>
            {
                request.Token.ThrowIfCancellationRequested();
                if (engine is null || requestedGpu != useGpu)
                {
                    CloseEngine();
                    requestedGpu = useGpu;
                    if (useGpu)
                    {
                        try { engine = StartEngine(gpu: true); }
                        catch (OnnxRuntimeException) { }
                        catch (DllNotFoundException) { }
                        catch (EntryPointNotFoundException) { }
                    }
                    engine ??= StartEngine(gpu: false);
                }

                request.Token.ThrowIfCancellationRequested();
                try
                {
                    return action(engine.Session, engine.Device);
                }
                catch (OnnxRuntimeException) when (engine.Device.Mode == "gpu" && !request.IsCancellationRequested)
                {
                    CloseEngine();
                    engine = StartEngine(gpu: false);
                    return action(engine.Session, engine.Device);
                }
            }, request.Token).ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    private Engine StartEngine(bool gpu)
    {
        using var options = new SessionOptions
        {
            ExecutionMode = ExecutionMode.ORT_SEQUENTIAL,
            EnableMemoryPattern = !gpu,
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 2, 1, 6),
            InterOpNumThreads = 1,
        };
        if (gpu) options.AppendExecutionProvider_DML();
        string gpuName = "DirectML";
        string cpuName = Registry.GetValue(@"HKEY_LOCAL_MACHINE\HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            "ProcessorNameString", "Processeur Windows") as string ?? "Processeur Windows";
        var device = gpu ? new ComputeDevice("gpu", gpuName) : new ComputeDevice("cpu", cpuName.Trim());
        var session = new InferenceSession(weights, options);
        return new Engine(session, device);
    }

    private int[] Encode(string text)
    {
        tokenizer ??= new Tokenizer(vocabPath: tokenizerFile);
        var encoded = tokenizer.Encode(text);
        int start = encoded.Length > 0 && encoded[0] == StartId ? 1 : 0;
        int end = encoded.Length > start && encoded[^1] == EndId ? encoded.Length - 1 : encoded.Length;
        return encoded.AsSpan(start, end - start).ToArray().Select(piece => (int)piece).ToArray();
    }

    internal static string Spelling(string word) => word.Normalize(NormalizationForm.FormC)
        .Replace('\'', '’').ToLowerInvariant();

    private static string MatchKey(string word) => Regex.Replace(Spelling(word).Normalize(NormalizationForm.FormD),
        @"\p{M}", "").Replace("œ", "oe", StringComparison.Ordinal).Replace("æ", "ae", StringComparison.Ordinal);

    private VocabularyWord[] ReadVocabulary()
    {
        const string marker = "<script id=\"completion-lexicon\" type=\"application/json\">";
        string page = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "web", "index.html"));
        int markerIndex = page.IndexOf(marker, StringComparison.Ordinal);
        if (markerIndex < 0) throw new InvalidDataException("Le lexique de complétion est absent.");
        int start = markerIndex + marker.Length;
        int end = page.IndexOf("</script>", start, StringComparison.Ordinal);
        using var lexicon = JsonDocument.Parse(page[start..end]);
        var known = lexicon.RootElement.GetProperty("words").EnumerateArray()
            .Select(word => Spelling(word.GetString()!)).ToHashSet(StringComparer.Ordinal);
        known.UnionWith(["a", "à", "y", "ô"]);
        using var tokenizerData = JsonDocument.Parse(File.ReadAllText(tokenizerFile));
        return tokenizerData.RootElement.GetProperty("model").GetProperty("vocab").EnumerateObject()
            .Where(item => known.Contains(Spelling(item.Name)))
            .Select(item => new VocabularyWord(item.Name, Spelling(item.Name), MatchKey(item.Name), item.Value.GetInt32())).ToArray();
    }

    private IEnumerable<VocabularyWord> RankedVocabulary(float[] logits, string prefix, HashSet<string> excluded,
        bool includeExact = false)
    {
        vocabulary ??= ReadVocabulary();
        string key = MatchKey(prefix);
        bool capital = prefix.Length > 0 && char.IsUpper(prefix[0]);
        return vocabulary
            .Where(word => !excluded.Contains(word.Spelling) && (includeExact || word.Key != key) &&
                word.Key.StartsWith(key, StringComparison.Ordinal) &&
                (key.Length == 0 || char.IsUpper(word.Word[0]) == capital))
            .OrderByDescending(word => logits[word.Id]);
    }

    private IEnumerable<string> SuggestedWords(float[] logits, string prefix, HashSet<string> excluded, bool includeExact = false) =>
        RankedVocabulary(logits, prefix, excluded, includeExact)
            .Select(word => prefix.Length == 0 ? word.Word :
                char.IsUpper(prefix[0]) ? char.ToUpperInvariant(word.Spelling[0]) + word.Spelling[1..] : word.Spelling)
            .Distinct(StringComparer.Ordinal);

    private Candidate[] Score(InferenceSession session, int[] left, int[] right, float[] firstLogits, string[] words,
        CancellationToken cancellation)
    {
        int[][] candidates = words.Select(Encode).ToArray();
        var prefixes = new Dictionary<string, MaskedPrefix>(StringComparer.Ordinal);
        foreach (var pieces in candidates)
        {
            for (int position = 0; position < pieces.Length; position++)
            {
                string key = string.Join(",", pieces.AsSpan(0, position).ToArray());
                if (!prefixes.TryGetValue(key, out var prefix))
                {
                    prefix = new MaskedPrefix(pieces[..position], []);
                    prefixes.Add(key, prefix);
                }
                prefix.Scores.TryAdd(pieces[position], 0);
            }
        }

        // The first mask selects words from the vocabulary and scores the first piece.
        // Longer words are then scored with the earlier pieces visible.
        if (prefixes.Remove("", out var first)) SetScores(firstLogits, first.Scores);
        foreach (var batch in prefixes.Values.Chunk(BatchSize))
        {
            var logits = Predict(session, left, right, batch.Select(prefix => prefix.Pieces).ToArray(), cancellation);
            for (int row = 0; row < batch.Length; row++) SetScores(logits[row], batch[row].Scores);
        }

        return Enumerable.Range(0, words.Length).Select(index =>
        {
            var pieces = candidates[index];
            double score = 0;
            for (int position = 0; position < pieces.Length; position++)
                score += (position == 0 ? first! : prefixes[string.Join(",", pieces.AsSpan(0, position).ToArray())])
                    .Scores[pieces[position]];
            return new Candidate(words[index], pieces.Length > 0 ? score / Math.Sqrt(pieces.Length) : double.NegativeInfinity);
        }).OrderByDescending(entry => entry.Score).ToArray();
    }

    private static void SetScores(float[] logits, Dictionary<int, double> scores)
    {
        double normalizer = LogNormalizer(logits, logits.Max());
        foreach (int piece in scores.Keys) scores[piece] = logits[piece] - normalizer;
    }

    private static double LogNormalizer(float[] logits, float max)
    {
        double sum = 0;
        foreach (float logit in logits) sum += Math.Exp(logit - max);
        return max + Math.Log(sum);
    }

    private static float[][] Predict(InferenceSession session, int[] left, int[] right, int[][] batch,
        CancellationToken cancellation)
    {
        cancellation.ThrowIfCancellationRequested();
        int width = left.Length + right.Length + batch.Max(pieces => pieces.Length) + 3;
        var ids = new long[batch.Length * width];
        var attentionMask = new long[ids.Length];
        var maskPositions = new long[batch.Length];

        for (int row = 0; row < batch.Length; row++)
        {
            int offset = row * width;
            int column = offset;
            ids[column++] = StartId;
            foreach (int piece in left) ids[column++] = piece;
            foreach (int piece in batch[row]) ids[column++] = piece;
            maskPositions[row] = column - offset;
            ids[column++] = MaskId;
            foreach (int piece in right) ids[column++] = piece;
            ids[column++] = EndId;
            Array.Fill(attentionMask, 1L, offset, column - offset);
            Array.Fill(ids, (long)PaddingId, column, offset + width - column);
        }

        long[] shape = [batch.Length, width];
        using var inputIds = OrtValue.CreateTensorValueFromMemory(ids, shape);
        using var attention = OrtValue.CreateTensorValueFromMemory(attentionMask, shape);
        using var maskIndices = OrtValue.CreateTensorValueFromMemory(maskPositions, [batch.Length]);
        var inputs = new Dictionary<string, OrtValue>
        {
            ["input_ids"] = inputIds,
            ["attention_mask"] = attention,
            ["mask_positions"] = maskIndices,
        };

        using var runOptions = new RunOptions();
        using var registration = cancellation.Register(() => runOptions.Terminate = true);
        try
        {
            using var output = session.Run(runOptions, inputs, ["logits"]);
            var logits = output[0].GetTensorDataAsSpan<float>();
            int vocabSize = logits.Length / batch.Length;
            var rows = new float[batch.Length][];
            for (int row = 0; row < batch.Length; row++)
                rows[row] = logits.Slice(row * vocabSize, vocabSize).ToArray();
            return rows;
        }
        catch (OnnxRuntimeException) when (cancellation.IsCancellationRequested)
        {
            throw new OperationCanceledException(cancellation);
        }
    }

    private void CloseEngine()
    {
        engine?.Session.Dispose();
        engine = null;
    }

    public async ValueTask DisposeAsync()
    {
        if (shutdown.IsCancellationRequested) return;
        shutdown.Cancel();
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            CloseEngine();
            tokenizer?.Dispose();
        }
        finally { gate.Release(); }
    }
}
