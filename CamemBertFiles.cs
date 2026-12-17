namespace ParoleLibre;

internal sealed class CamemBertFiles(string directory)
{
    private static readonly Uri WeightsUrl = new(
        "https://huggingface.co/almanach/camembertv2-base/resolve/34daf7200a3a9fdfe1f5b8796238a7ec51dfa1c6/model.safetensors");
    private static readonly Uri TokenizerUrl = new(
        "https://huggingface.co/almanach/camembertv2-base/resolve/011d27517bdaa3a9aedfd9f1281680fe936696c0/tokenizer.json");
    private const string WeightsHash = "632617234a6fa64239b427be9a5325c930a26f3f3c11ede90d3040cf53d6b6dc";
    private const string TokenizerHash = "9a73847b1816a4ba8f99a11e602fc983d717b3cc393696239b2a57d32adbedca";
    private const long WeightsSize = 446571264;
    private const long TokenizerSize = 755933;
    internal const long DownloadSize = WeightsSize + TokenizerSize;

    internal string Weights => Path.Combine(directory, "camembertv2.safetensors");
    internal string Tokenizer => Path.Combine(directory, "camembertv2-tokenizer.json");
    internal string Graph => Path.Combine(directory, "camembertv2.onnx");
    internal bool IsDownloaded =>
        new FileInfo(Weights) is { Exists: true } weights && weights.Length == WeightsSize &&
        new FileInfo(Tokenizer) is { Exists: true } tokenizer && tokenizer.Length == TokenizerSize;

    internal async Task DownloadAsync(Action<int> progress, CancellationToken token)
    {
        await VerifiedDownload.SaveAsync(TokenizerUrl, Tokenizer, TokenizerSize, TokenizerHash, _ => { }, token);
        await VerifiedDownload.SaveAsync(WeightsUrl, Weights, WeightsSize, WeightsHash, progress, token);
    }

    internal async Task VerifyAsync(CancellationToken token)
    {
        if (!IsDownloaded ||
            !await VerifiedDownload.HasHashAsync(Weights, WeightsHash, token) ||
            !await VerifiedDownload.HasHashAsync(Tokenizer, TokenizerHash, token))
            throw new IOException("Les fichiers de CamemBERTv2 sont incomplets ou altérés.");
    }

    internal void PrepareGraph() =>
        File.Copy(Path.Combine(AppContext.BaseDirectory, "model-assets", "camembertv2.onnx"), Graph, overwrite: true);

    internal void Remove()
    {
        File.Delete(Graph);
        File.Delete(Weights);
        File.Delete(Tokenizer);
    }
}
