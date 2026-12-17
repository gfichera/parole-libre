using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Win32;

namespace ParoleLibre;

internal static class VerifiedDownload
{
    internal static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(40) };

    internal static async Task<bool> HasHashAsync(string path, string hash, CancellationToken token)
    {
        await using var file = File.OpenRead(path);
        return Convert.ToHexString(await SHA256.HashDataAsync(file, token)).Equals(hash, StringComparison.OrdinalIgnoreCase);
    }

    internal static async Task SaveAsync(Uri url, string path, long size, string hash, Action<int> progress,
        CancellationToken token)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string temporary = path + ".part";
        try
        {
            using var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token);
            response.EnsureSuccessStatusCode();
            await using var input = await response.Content.ReadAsStreamAsync(token);
            using var checksum = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            byte[] buffer = new byte[128 * 1024];
            long total = 0;
            int previous = -1;
            await using (var output = File.Create(temporary))
            {
                int read;
                while ((read = await input.ReadAsync(buffer, token)) != 0)
                {
                    total += read;
                    if (total > size) throw new IOException("Taille du téléchargement invalide.");
                    checksum.AppendData(buffer, 0, read);
                    await output.WriteAsync(buffer.AsMemory(0, read), token);
                    int percent = (int)(100 * total / size);
                    if (percent == previous) continue;
                    previous = percent;
                    progress(percent);
                }
            }
            if (total != size || !Convert.ToHexString(checksum.GetHashAndReset()).Equals(hash, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Le téléchargement ne correspond pas à son empreinte.");
            token.ThrowIfCancellationRequested();
            File.Move(temporary, path, overwrite: true);
        }
        finally { File.Delete(temporary); }
    }
}

internal sealed class DesktopOptions(string profileDirectory) : IDisposable
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupValue = "ParoleLibre";
    private const string Releases = "https://api.github.com/repos/gfichera/parole-libre/releases?per_page=100";
    private const string ReleaseDownloads = "https://github.com/gfichera/parole-libre/releases/download/";

    internal sealed record Preferences(bool FullScreen = false, bool AutomaticUpdates = false);
    internal sealed record PreparedUpdate(string Path, string Hash);
    private sealed record ReleaseAsset(Uri Url, long Size, string? Hash);
    private sealed record PublishedRelease(Version Version, ReleaseAsset? Asset);
    private readonly string preferencesPath = Path.Combine(profileDirectory, "preferences-windows.json");
    private readonly string updateDirectory = Path.Combine(profileDirectory, "MisesAJour");
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource? activeCheck;
    internal Preferences Current { get; private set; } = LoadPreferences(Path.Combine(profileDirectory, "preferences-windows.json"));
    internal PreparedUpdate? PendingUpdate { get; private set; }

    internal static bool StartsWithWindows
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue(StartupValue) as string == $"\"{Application.ExecutablePath}\"";
        }
        set
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (value) key.SetValue(StartupValue, $"\"{Application.ExecutablePath}\"");
            else key.DeleteValue(StartupValue, throwOnMissingValue: false);
        }
    }

    private static Preferences LoadPreferences(string path)
    {
        try { return JsonSerializer.Deserialize<Preferences>(File.ReadAllText(path)) ?? new(); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { return new(); }
    }

    internal void Save(Preferences preferences)
    {
        if (Current == preferences) return;
        Directory.CreateDirectory(Path.GetDirectoryName(preferencesPath)!);
        string temporary = preferencesPath + ".tmp";
        try
        {
            File.WriteAllText(temporary, JsonSerializer.Serialize(preferences));
            File.Move(temporary, preferencesPath, overwrite: true);
        }
        finally { File.Delete(temporary); }
        Current = preferences;
        if (!preferences.AutomaticUpdates)
        {
            activeCheck?.Cancel();
            PendingUpdate = null;
        }
    }

    internal async Task CheckAsync(Action<string> notify)
    {
        if (activeCheck is not null) return;
        using var requestLifetime = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        activeCheck = requestLifetime;
        var token = requestLifetime.Token;
        try
        {
            notify("Recherche d’une mise à jour…");
            var installed = NormalizeVersion(typeof(DesktopOptions).Assembly.GetName().Version!);
            var published = await FindPublishedReleaseAsync(token);
            if (published is null)
            {
                notify($"Version installée {installed}. Aucune version stable publiée sur GitHub.");
                return;
            }
            var version = published.Version;
            if (version < installed)
            {
                notify($"Version installée {installed}. Dernière version publique sur GitHub {version}. Aucune mise à jour publiée.");
                return;
            }
            if (version == installed)
            {
                notify($"Parole libre {installed} est à jour.");
                return;
            }
            if (published.Asset is not { } asset)
            {
                notify($"Version {version} publiée sur GitHub. L’installateur Windows x64 est indisponible.");
                return;
            }
            if (!Current.AutomaticUpdates)
            {
                notify($"Version {version} disponible sur GitHub. Version installée {installed}.");
                return;
            }
            if (asset.Hash is not { } hash)
            {
                notify($"Installateur {version} disponible sur GitHub. Son empreinte SHA-256 est indisponible.");
                return;
            }
            string path = Path.Combine(updateDirectory, $"Parole-Libre-{version}.exe");
            if (!File.Exists(path) || !await VerifiedDownload.HasHashAsync(path, hash, token))
                await VerifiedDownload.SaveAsync(asset.Url, path, asset.Size, hash,
                    percent => notify($"Téléchargement de la mise à jour · {percent} %"), token);
            token.ThrowIfCancellationRequested();
            PendingUpdate = new(path, hash);
            notify($"Version {version} prête. Elle s’installera à la fermeture de Parole libre.");
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception error) when (error is HttpRequestException or JsonException or IOException or
            UnauthorizedAccessException or KeyNotFoundException or InvalidOperationException or OperationCanceledException)
        {
            notify("Impossible de vérifier ou de télécharger la mise à jour.");
        }
        finally { activeCheck = null; }
    }

    private static Version NormalizeVersion(Version version) => version.Revision > 0
        ? version : new Version(version.Major, version.Minor, Math.Max(version.Build, 0));

    private static async Task<PublishedRelease?> FindPublishedReleaseAsync(CancellationToken token)
    {
        PublishedRelease? newest = null;
        for (int page = 1; ; page++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, $"{Releases}&page={page}");
            request.Headers.UserAgent.ParseAdd("ParoleLibre/1.0");
            request.Headers.Accept.ParseAdd("application/vnd.github+json");
            request.Headers.CacheControl = new CacheControlHeaderValue { NoCache = true };
            using var response = await VerifiedDownload.Http.SendAsync(request, token);
            if (page == 1 && response.StatusCode == HttpStatusCode.NotFound) return null;
            response.EnsureSuccessStatusCode();
            using var releases = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            newest = SelectNewestRelease(releases.RootElement, newest);
            if (!response.Headers.TryGetValues("Link", out var links) ||
                !links.Any(link => link.Contains("rel=\"next\"", StringComparison.Ordinal))) return newest;
        }
    }

    private static PublishedRelease? SelectNewestRelease(JsonElement releases, PublishedRelease? newest)
    {
        foreach (var release in releases.EnumerateArray())
        {
            if (release.GetProperty("draft").GetBoolean() || release.GetProperty("prerelease").GetBoolean() ||
                release.GetProperty("tag_name").GetString() is not { } tag ||
                !Version.TryParse(tag.TrimStart('v', 'V'), out var parsed)) continue;
            var version = NormalizeVersion(parsed);
            if (newest is not null && version < newest.Version) continue;

            var asset = FindInstaller(release.GetProperty("assets"), tag, version);
            if (newest is null || version > newest.Version || (newest.Asset?.Hash is null && asset?.Hash is not null) ||
                (newest.Asset is null && asset is not null)) newest = new(version, asset);
        }
        return newest;
    }

    private static ReleaseAsset? FindInstaller(JsonElement assets, string tag, Version version)
    {
        ReleaseAsset? installer = null;
        foreach (var asset in assets.EnumerateArray())
        {
            string? name = asset.GetProperty("name").GetString();
            if (name != $"Parole-Libre-{version}-Windows-x64.exe" &&
                name != $"Parole-Libre-CamemBERT-{version}-Windows-x64.exe") continue;
            string url = ReleaseDownloads + Uri.EscapeDataString(tag) + "/" + name;
            if (asset.GetProperty("state").GetString() != "uploaded" ||
                asset.GetProperty("browser_download_url").GetString() != url ||
                !asset.GetProperty("size").TryGetInt64(out long size) || size <= 0) continue;

            string? hash = asset.TryGetProperty("digest", out var digestValue) &&
                digestValue.GetString() is { Length: 71 } digest && digest.StartsWith("sha256:", StringComparison.Ordinal) &&
                digest[7..].All(Uri.IsHexDigit) ? digest[7..] : null;
            installer = new(new Uri(url), size, hash);
            if (hash is not null) return installer;
        }
        return installer;
    }

    internal static void Install(PreparedUpdate update)
    {
        try
        {
            if (!VerifiedDownload.HasHashAsync(update.Path, update.Hash, CancellationToken.None).GetAwaiter().GetResult()) return;
            Process.Start(new ProcessStartInfo(update.Path, "/S") { UseShellExecute = false, CreateNoWindow = true })?.Dispose();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            MessageBox.Show("Impossible d’installer la mise à jour.", "Parole libre", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
    }

    public void Dispose() => lifetime.Cancel();
}
