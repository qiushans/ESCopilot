using System.Buffers.Binary;
using System.Text;
using System.Text.Json;
using NAudio.CoreAudioApi;
using NAudio.MediaFoundation;
using NAudio.Wave;

Console.OutputEncoding = Encoding.UTF8;

try
{
    MediaFoundationApi.Startup();
}
catch
{
    // Capture can still produce native-format WAV files if resampling is unavailable.
}

var app = new SidecarApp();
await app.RunAsync();

try
{
    MediaFoundationApi.Shutdown();
}
catch
{
}

internal sealed class SidecarApp
{
    private readonly object _writeLock = new();
    private readonly List<SourceCapture> _captures = [];
    private bool _shuttingDown;

    public async Task RunAsync()
    {
        Emit(new { type = "ready", version = SidecarConstants.Version });

        while (!_shuttingDown)
        {
            var line = await Console.In.ReadLineAsync();
            if (line is null) break;
            if (string.IsNullOrWhiteSpace(line)) continue;

            try
            {
                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                var cmd = GetString(root, "cmd");
                switch (cmd)
                {
                    case "list-devices":
                        EmitDeviceList();
                        break;
                    case "start":
                        await StartAsync(ParseStartCommand(root));
                        break;
                    case "stop":
                        Stop("user");
                        break;
                    case "shutdown":
                        Stop("shutdown");
                        _shuttingDown = true;
                        break;
                    default:
                        EmitError("Unknown command", cmd ?? line);
                        break;
                }
            }
            catch (Exception ex)
            {
                EmitError("Command failed", ex.ToString());
            }
        }
    }

    private Task StartAsync(StartCommand command)
    {
        if (_captures.Count > 0)
        {
            Emit(new { type = "capture.start_ignored_already_running", message = "Capture is already running; start command ignored." });
            return Task.CompletedTask;
        }
        Directory.CreateDirectory(Path.Combine(command.OutputDir, command.SessionId));

        foreach (var source in command.Sources.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (source is not ("system" or "mic")) continue;
            try
            {
                var capture = new SourceCapture(source, command, Emit, EmitError);
                capture.Start();
                _captures.Add(capture);
            }
            catch (Exception ex)
            {
                EmitError(source == "system" ? "Failed to start WASAPI loopback capture" : "Failed to start WASAPI microphone capture", ex.ToString());
            }
        }

        if (_captures.Count == 0) EmitError("No capture sources started", string.Join(",", command.Sources));
        return Task.CompletedTask;
    }

    private void Stop(string reason)
    {
        foreach (var capture in _captures.ToArray())
        {
            try
            {
                capture.Dispose();
            }
            catch (Exception ex)
            {
                EmitError("Failed to stop capture", ex.ToString());
            }
        }
        _captures.Clear();
        Emit(new { type = "stopped", reason });
    }

    private void EmitDeviceList()
    {
        var devices = new List<object>
        {
            new { id = "default-loopback", name = "Default System Audio", kind = "system" },
            new { id = "default-mic", name = "Default Microphone", kind = "mic" },
        };

        try
        {
            using var enumerator = new MMDeviceEnumerator();
            foreach (var device in enumerator.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
            {
                devices.Add(new { id = $"loopback:{device.ID}", name = device.FriendlyName, kind = "system" });
            }
            foreach (var device in enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active))
            {
                devices.Add(new { id = $"mic:{device.ID}", name = device.FriendlyName, kind = "mic" });
            }
        }
        catch (Exception ex)
        {
            EmitError("Failed to enumerate audio devices", ex.ToString());
        }

        Emit(new { type = "device-list", devices });
    }

    private void Emit(object payload)
    {
        var json = JsonSerializer.Serialize(payload, JsonOptions.Default);
        lock (_writeLock)
        {
            Console.Out.WriteLine(json);
            Console.Out.Flush();
        }
    }

    private void EmitError(string message, string? details = null)
    {
        Emit(new { type = "error", message, details });
    }

    private static StartCommand ParseStartCommand(JsonElement root)
    {
        var sources = new List<string>();
        if (root.TryGetProperty("sources", out var sourcesElement) && sourcesElement.ValueKind == JsonValueKind.Array)
        {
            foreach (var source in sourcesElement.EnumerateArray())
            {
                var value = source.GetString();
                if (!string.IsNullOrWhiteSpace(value)) sources.Add(value);
            }
        }
        if (sources.Count == 0) sources.Add("system");

        return new StartCommand
        {
            SessionId = GetString(root, "sessionId") ?? "default-session",
            Sources = sources.ToArray(),
            ChunkSeconds = Math.Clamp(GetInt(root, "chunkSeconds", 8), 3, 120),
            OverlapMs = Math.Clamp(GetInt(root, "overlapMs", 500), 0, 10000),
            SampleRate = Math.Clamp(GetInt(root, "sampleRate", 16000), 8000, 48000),
            Channels = Math.Clamp(GetInt(root, "channels", 1), 1, 2),
            OutputDir = GetString(root, "outputDir") ?? Path.Combine(Environment.CurrentDirectory, "storage", "audio-temp"),
            VadEnabled = GetBool(root, "vadEnabled", false),
            VadRmsThreshold = GetDouble(root, "vadRmsThreshold", 0.008),
            ForceChunk = GetBool(root, "forceChunk", true),
        };
    }

    private static string? GetString(JsonElement root, string name)
    {
        return root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    private static int GetInt(JsonElement root, string name, int fallback)
    {
        return root.TryGetProperty(name, out var value) && value.TryGetInt32(out var parsed) ? parsed : fallback;
    }

    private static bool GetBool(JsonElement root, string name, bool fallback)
    {
        return root.TryGetProperty(name, out var value) && value.ValueKind is JsonValueKind.True or JsonValueKind.False ? value.GetBoolean() : fallback;
    }

    private static double GetDouble(JsonElement root, string name, double fallback)
    {
        return root.TryGetProperty(name, out var value) && value.TryGetDouble(out var parsed) ? parsed : fallback;
    }
}

internal sealed class SourceCapture : IDisposable
{
    private readonly string _source;
    private readonly StartCommand _command;
    private readonly Action<object> _emit;
    private readonly Action<string, string?> _emitError;
    private readonly object _bufferLock = new();
    private readonly object _flushLock = new();
    private readonly MemoryStream _buffer = new();
    private byte[] _overlap = [];
    private WasapiCapture? _capture;
    private Timer? _chunkTimer;
    private int _chunkIndex;
    private long _nextStartMs;
    private DateTimeOffset _lastLevelAt = DateTimeOffset.MinValue;

    public SourceCapture(string source, StartCommand command, Action<object> emit, Action<string, string?> emitError)
    {
        _source = source;
        _command = command;
        _emit = emit;
        _emitError = emitError;
    }

    public void Start()
    {
        _capture = CreateCapture();
        _capture.DataAvailable += OnDataAvailable;
        _capture.RecordingStopped += (_, args) =>
        {
            if (args.Exception is not null) _emitError($"WASAPI {_source} capture stopped with an error", args.Exception.ToString());
        };
        _capture.StartRecording();
        var interval = TimeSpan.FromSeconds(_command.ChunkSeconds);
        _chunkTimer = new Timer(_ =>
        {
            try
            {
                FlushChunk(_command.ForceChunk, "timer");
            }
            catch (Exception ex)
            {
                _emitError("Failed to flush audio chunk", ex.ToString());
            }
        }, null, interval, interval);
    }

    private WasapiCapture CreateCapture()
    {
        using var enumerator = new MMDeviceEnumerator();
        if (_source == "system")
        {
            var render = GetDefaultEndpoint(enumerator, DataFlow.Render, Role.Multimedia, Role.Console, Role.Communications);
            return new WasapiLoopbackCapture(render);
        }

        var mic = GetDefaultEndpoint(enumerator, DataFlow.Capture, Role.Communications, Role.Multimedia, Role.Console);
        return new WasapiCapture(mic);
    }

    private static MMDevice GetDefaultEndpoint(MMDeviceEnumerator enumerator, DataFlow dataFlow, params Role[] roles)
    {
        Exception? lastError = null;
        foreach (var role in roles)
        {
            try
            {
                return enumerator.GetDefaultAudioEndpoint(dataFlow, role);
            }
            catch (Exception ex)
            {
                lastError = ex;
            }
        }
        try
        {
            var endpoints = enumerator.EnumerateAudioEndPoints(dataFlow, DeviceState.Active);
            if (endpoints.Count > 0) return endpoints[0];
        }
        catch (Exception ex)
        {
            lastError = ex;
        }
        throw new InvalidOperationException($"No default {dataFlow} audio endpoint is available.", lastError);
    }

    private void OnDataAvailable(object? sender, WaveInEventArgs args)
    {
        byte[] copy;
        lock (_bufferLock)
        {
            _buffer.Write(args.Buffer, 0, args.BytesRecorded);
            copy = args.Buffer.AsSpan(0, args.BytesRecorded).ToArray();
        }

        var levels = AudioMath.CalculateLevels(copy, _capture?.WaveFormat);
        var now = DateTimeOffset.UtcNow;
        if ((now - _lastLevelAt).TotalMilliseconds >= 250)
        {
            _lastLevelAt = now;
            _emit(new { type = "level", source = _source, rms = levels.Rms, peak = levels.Peak });
        }
    }

    private void FlushChunk(bool force, string reason)
    {
        lock (_flushLock)
        {
            FlushChunkLocked(force, reason);
        }
    }

    private void FlushChunkLocked(bool force, string reason)
    {
        if (_capture is null) return;
        var finalFlush = reason is "stop" or "shutdown";
        if (finalFlush)
        {
            _emit(new
            {
                type = "chunk.final_flush",
                source = _source,
                reason,
                final = true,
            });
        }

        byte[] current;
        lock (_bufferLock)
        {
            _emit(new
            {
                type = "chunk.timer_tick",
                source = _source,
                reason,
                final = finalFlush,
                bufferedBytes = _buffer.Length,
                overlapBytes = _overlap.Length,
                forceChunk = _command.ForceChunk,
            });
            if (_buffer.Length == 0)
            {
                _emit(new
                {
                    type = "chunk.empty_buffer",
                    source = _source,
                    reason,
                    final = finalFlush,
                    bufferedBytes = 0,
                    forceChunk = _command.ForceChunk,
                });
                return;
            }
            current = _buffer.ToArray();
            _buffer.SetLength(0);
        }

        var combined = new byte[_overlap.Length + current.Length];
        Buffer.BlockCopy(_overlap, 0, combined, 0, _overlap.Length);
        Buffer.BlockCopy(current, 0, combined, _overlap.Length, current.Length);

        var levels = AudioMath.CalculateLevels(combined, _capture.WaveFormat);
        if (!force && _command.VadEnabled && levels.Rms < _command.VadRmsThreshold)
        {
            _overlap = Tail(current, OverlapBytes(_capture.WaveFormat));
            _nextStartMs += _command.ChunkSeconds * 1000L;
            _emit(new
            {
                type = "chunk.vad_skipped",
                source = _source,
                reason,
                rms = levels.Rms,
                peak = levels.Peak,
                vadRmsThreshold = _command.VadRmsThreshold,
            });
            return;
        }

        var sessionDir = Path.Combine(_command.OutputDir, _command.SessionId);
        Directory.CreateDirectory(sessionDir);
        var chunkNumber = Interlocked.Increment(ref _chunkIndex);
        var path = Path.Combine(sessionDir, $"{_source}-{chunkNumber:000000}.wav");

        var startMs = Math.Max(0, _nextStartMs - (_overlap.Length > 0 ? _command.OverlapMs : 0));
        var durationMs = AudioMath.DurationMs(combined.Length, _capture.WaveFormat);
        var endMs = startMs + durationMs;
        var sampleCount = AudioMath.SampleCount(combined.Length, _capture.WaveFormat);
        _emit(new
        {
            type = "chunk.write_started",
            source = _source,
            path = NormalizePath(path),
            reason,
            final = finalFlush,
            sampleCount,
            durationMs,
            rms = levels.Rms,
            peak = levels.Peak,
        });

        var writeResult = WavWriter.WriteChunk(path, combined, _capture.WaveFormat, _command.SampleRate, _command.Channels);
        var fileSize = new FileInfo(path).Length;
        var wavHeaderValid = WavWriter.HasValidWavHeader(path);
        _emit(new
        {
            type = "chunk.write_completed",
            source = _source,
            path = NormalizePath(path),
            reason,
            final = finalFlush,
            sampleCount,
            durationMs,
            rms = levels.Rms,
            peak = levels.Peak,
            fileSize,
            wavHeaderValid,
            actualFormat = writeResult.Format,
        });

        if (!wavHeaderValid || fileSize <= 44)
        {
            _emitError("WAV chunk validation failed", $"{path} size={fileSize} wavHeaderValid={wavHeaderValid}");
            _overlap = Tail(current, OverlapBytes(_capture.WaveFormat));
            _nextStartMs += _command.ChunkSeconds * 1000L;
            return;
        }

        _emit(new
        {
            type = "chunk",
            source = _source,
            path = NormalizePath(path),
            final = finalFlush,
            startMs,
            endMs,
            durationMs,
            rms = levels.Rms,
            peak = levels.Peak,
            sampleCount,
            fileSize,
            wavHeaderValid,
            actualFormat = writeResult.Format,
        });

        _overlap = Tail(current, OverlapBytes(_capture.WaveFormat));
        _nextStartMs += _command.ChunkSeconds * 1000L;
    }

    private int OverlapBytes(WaveFormat waveFormat)
    {
        if (_command.OverlapMs <= 0) return 0;
        var bytesPerMs = waveFormat.AverageBytesPerSecond / 1000.0;
        return Math.Max(0, (int)Math.Round(bytesPerMs * _command.OverlapMs));
    }

    private static byte[] Tail(byte[] data, int length)
    {
        if (length <= 0 || data.Length == 0) return [];
        if (data.Length <= length) return data.ToArray();
        return data.AsSpan(data.Length - length, length).ToArray();
    }

    private static string NormalizePath(string path)
    {
        return path.Replace('\\', '/');
    }

    public void Dispose()
    {
        _chunkTimer?.Dispose();
        _chunkTimer = null;
        FlushChunk(true, "stop");
        if (_capture is not null)
        {
            _capture.DataAvailable -= OnDataAvailable;
            try
            {
                _capture.StopRecording();
            }
            catch
            {
            }
            _capture.Dispose();
        }
        _buffer.Dispose();
    }
}

internal static class WavWriter
{
    public static WavWriteResult WriteChunk(string path, byte[] bytes, WaveFormat sourceFormat, int targetSampleRate, int targetChannels)
    {
        var targetFormat = new WaveFormat(targetSampleRate, 16, targetChannels);
        using var input = new RawSourceWaveStream(new MemoryStream(bytes), sourceFormat);
        try
        {
            using var resampler = new MediaFoundationResampler(input, targetFormat)
            {
                ResamplerQuality = 60,
            };
            WaveFileWriter.CreateWaveFile(path, resampler);
            return new WavWriteResult(new { sampleRate = targetFormat.SampleRate, channels = targetFormat.Channels, bitsPerSample = targetFormat.BitsPerSample, encoding = "pcm16" });
        }
        catch
        {
            input.Position = 0;
            WaveFileWriter.CreateWaveFile(path, input);
            return new WavWriteResult(new { sampleRate = sourceFormat.SampleRate, channels = sourceFormat.Channels, bitsPerSample = sourceFormat.BitsPerSample, encoding = sourceFormat.Encoding.ToString() });
        }
    }

    public static bool HasValidWavHeader(string path)
    {
        if (!File.Exists(path)) return false;
        Span<byte> header = stackalloc byte[12];
        using var stream = File.OpenRead(path);
        if (stream.Read(header) < header.Length) return false;
        return Encoding.ASCII.GetString(header[..4]) == "RIFF" && Encoding.ASCII.GetString(header[8..12]) == "WAVE";
    }
}

internal sealed record WavWriteResult(object Format);

internal static class AudioMath
{
    public static (double Rms, double Peak) CalculateLevels(byte[] bytes, WaveFormat? format)
    {
        if (bytes.Length == 0 || format is null) return (0, 0);

        if (format.Encoding == WaveFormatEncoding.IeeeFloat && format.BitsPerSample == 32)
        {
            var sampleCount = bytes.Length / 4;
            if (sampleCount == 0) return (0, 0);
            double sum = 0;
            double peak = 0;
            for (var i = 0; i < sampleCount; i++)
            {
                var sample = BitConverter.ToSingle(bytes, i * 4);
                var abs = Math.Abs(sample);
                sum += sample * sample;
                if (abs > peak) peak = abs;
            }
            return (Math.Sqrt(sum / sampleCount), Math.Min(1, peak));
        }

        if (format.Encoding == WaveFormatEncoding.Pcm && format.BitsPerSample == 16)
        {
            var sampleCount = bytes.Length / 2;
            if (sampleCount == 0) return (0, 0);
            double sum = 0;
            double peak = 0;
            for (var i = 0; i < sampleCount; i++)
            {
                var sample = BinaryPrimitives.ReadInt16LittleEndian(bytes.AsSpan(i * 2, 2)) / 32768.0;
                var abs = Math.Abs(sample);
                sum += sample * sample;
                if (abs > peak) peak = abs;
            }
            return (Math.Sqrt(sum / sampleCount), Math.Min(1, peak));
        }

        double byteSum = 0;
        double bytePeak = 0;
        foreach (var value in bytes)
        {
            var sample = Math.Abs((value - 128) / 128.0);
            byteSum += sample * sample;
            if (sample > bytePeak) bytePeak = sample;
        }
        return (Math.Sqrt(byteSum / bytes.Length), Math.Min(1, bytePeak));
    }

    public static long DurationMs(int byteLength, WaveFormat format)
    {
        if (format.AverageBytesPerSecond <= 0) return 0;
        return (long)Math.Round(byteLength * 1000.0 / format.AverageBytesPerSecond);
    }

    public static long SampleCount(int byteLength, WaveFormat format)
    {
        var bytesPerSampleFrame = Math.Max(1, format.BlockAlign);
        return byteLength / bytesPerSampleFrame;
    }
}

internal sealed class StartCommand
{
    public string SessionId { get; init; } = "default-session";
    public string[] Sources { get; init; } = ["system"];
    public int ChunkSeconds { get; init; } = 8;
    public int OverlapMs { get; init; } = 500;
    public int SampleRate { get; init; } = 16000;
    public int Channels { get; init; } = 1;
    public string OutputDir { get; init; } = Path.Combine(Environment.CurrentDirectory, "storage", "audio-temp");
    public bool VadEnabled { get; init; } = false;
    public double VadRmsThreshold { get; init; } = 0.008;
    public bool ForceChunk { get; init; } = true;
}

internal static class JsonOptions
{
    public static readonly JsonSerializerOptions Default = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };
}

internal static class SidecarConstants
{
    public const string Version = "0.1.0";
}
