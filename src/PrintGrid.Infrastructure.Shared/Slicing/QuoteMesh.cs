using System.Globalization;
using System.IO.Compression;
using System.Numerics;
using System.Xml;
using System.Xml.Linq;

namespace PrintGrid.Infrastructure.Shared.Slicing;

/// <summary>Mesh preparation only; all extrusion/time estimates come from CuraEngine.</summary>
public static class QuoteMesh
{
    public sealed record Triangle(Vector3 A, Vector3 B, Vector3 C);

    public static IReadOnlyList<List<Triangle>> Read(Stream stream, string format)
    {
        try { return ReadCore(stream, format); }
        catch (Exception e) when (e is XmlException or FormatException or OverflowException or ArgumentException or IndexOutOfRangeException or NullReferenceException)
        { throw new InvalidDataException("File mesh thiếu dữ liệu, tọa độ hoặc tham chiếu không hợp lệ.", e); }
    }

    private static IReadOnlyList<List<Triangle>> ReadCore(Stream stream, string format)
    {
        var groups = new SortedDictionary<string, List<Triangle>>(StringComparer.Ordinal);
        if (format.TrimStart('.').Equals("3MF", StringComparison.OrdinalIgnoreCase)) Read3Mf(stream, groups);
        else if (format.TrimStart('.').Equals("STL", StringComparison.OrdinalIgnoreCase)) groups["0"] = ReadStl(stream);
        else throw new InvalidDataException("Báo giá CuraEngine hiện nhận STL một màu hoặc 3MF có phân vùng vật liệu. Hãy xuất file sang định dạng phù hợp.");
        if (groups.Count == 0 || groups.Values.Any(g => g.Count == 0) || groups.Values.Sum(g => (long)g.Count) > 1_000_000)
            throw new InvalidDataException("File rỗng hoặc vượt giới hạn 1 triệu mặt cho báo giá tự động.");
        return [.. groups.Values];
    }

    private static List<Triangle> ReadStl(Stream stream)
    {
        using var reader = new BinaryReader(stream, System.Text.Encoding.UTF8, leaveOpen: true);
        if (stream.Length >= 84)
        {
            stream.Position = 80;
            var count = reader.ReadUInt32();
            if (84L + 50L * count == stream.Length)
            {
                if (count > 1_000_000) throw new InvalidDataException("File quá nhiều mặt.");
                var triangles = new List<Triangle>();
                for (var i = 0; i < count; i++)
                {
                    reader.ReadBytes(12);
                    triangles.Add(new Triangle(Point(), Point(), Point()));
                    reader.ReadUInt16();
                    continue;
                    Vector3 Point() => Checked(new Vector3(reader.ReadSingle(), reader.ReadSingle(), reader.ReadSingle()));
                }
                return triangles;
            }
        }
        stream.Position = 0;
        using var text = new StreamReader(stream, leaveOpen: true);
        var vertices = new List<Vector3>();
        while (text.ReadLine() is { } line)
        {
            var tokens = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (tokens is not ["vertex", _, _, _]) continue;
            vertices.Add(Checked(new Vector3(F(tokens[1]), F(tokens[2]), F(tokens[3]))));
            if (vertices.Count > 3_000_000) throw new InvalidDataException("File quá nhiều mặt.");
        }
        if (vertices.Count == 0 || vertices.Count % 3 != 0) throw new InvalidDataException("STL không hợp lệ.");
        return [.. vertices.Chunk(3).Select(v => new Triangle(v[0], v[1], v[2]))];
    }

    private static void Read3Mf(Stream stream, SortedDictionary<string, List<Triangle>> groups)
    {
        using var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true);
        var entry = archive.GetEntry("3D/3dmodel.model") ?? archive.Entries.FirstOrDefault(e => e.FullName.EndsWith(".model", StringComparison.OrdinalIgnoreCase));
        if (entry is null || entry.Length > 100_000_000) throw new InvalidDataException("3MF thiếu model hoặc quá lớn.");
        using var input = entry.Open();
        using var xml = XmlReader.Create(input, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, MaxCharactersInDocument = 100_000_000 });
        var doc = XDocument.Load(xml);
        var root = doc.Root ?? throw new InvalidDataException("3MF rỗng.");
        var ns = root.Name.Namespace;
        var unit = (string?)root.Attribute("unit") ?? "millimeter";
        var factor = unit switch { "millimeter" => 1f, "micron" => .001f, "centimeter" => 10f,
            "meter" => 1000f, "inch" => 25.4f, "foot" => 304.8f, _ => throw new InvalidDataException("Đơn vị 3MF không hỗ trợ.") };
        var objects = root.Element(ns + "resources")?.Elements(ns + "object").ToDictionary(o => (string)o.Attribute("id")!)
            ?? throw new InvalidDataException("3MF thiếu resources.");
        var total = 0;
        foreach (var item in root.Element(ns + "build")?.Elements(ns + "item") ?? [])
            Visit((string)item.Attribute("objectid")!, Transform((string?)item.Attribute("transform")), []);
        return;

        void Visit(string id, Matrix4x4 transform, HashSet<string> path)
        {
            if (!path.Add(id) || path.Count > 64 || !objects.TryGetValue(id, out var obj)) throw new InvalidDataException("3MF tham chiếu component không hợp lệ.");
            var mesh = obj.Element(ns + "mesh");
            if (mesh is not null)
            {
                var vertices = mesh.Element(ns + "vertices")!.Elements(ns + "vertex")
                    .Select(v => Checked(Vector3.Transform(new(F((string)v.Attribute("x")!), F((string)v.Attribute("y")!), F((string)v.Attribute("z")!)), transform) * factor)).ToArray();
                foreach (var t in mesh.Element(ns + "triangles")!.Elements(ns + "triangle"))
                {
                    var p = (string?)t.Attribute("p1") ?? (string?)obj.Attribute("pindex") ?? "0";
                    if (((string?)t.Attribute("p2") is { } p2 && p2 != p) || ((string?)t.Attribute("p3") is { } p3 && p3 != p))
                        throw new InvalidDataException("3MF có màu nội suy trên mặt. Hãy xuất các vùng màu thành vật liệu riêng.");
                    var pid = (string?)t.Attribute("pid") ?? (string?)obj.Attribute("pid") ?? "0";
                    var key = $"{pid.PadLeft(10, '0')}:{p.PadLeft(10, '0')}";
                    if (!groups.TryGetValue(key, out var list)) groups[key] = list = [];
                    list.Add(new Triangle(vertices[Index("v1")], vertices[Index("v2")], vertices[Index("v3")]));
                    if (++total > 1_000_000) throw new InvalidDataException("File quá nhiều mặt.");
                    continue;
                    int Index(string a) => int.Parse((string)t.Attribute(a)!, CultureInfo.InvariantCulture);
                }
            }
            foreach (var c in obj.Element(ns + "components")?.Elements(ns + "component") ?? [])
            {
                if (c.Attributes().Any(a => a.Name.LocalName == "path")) throw new InvalidDataException("3MF tham chiếu model ngoài chưa được hỗ trợ.");
                Visit((string)c.Attribute("objectid")!, Transform((string?)c.Attribute("transform")) * transform, new(path));
            }
        }
    }

    private static Matrix4x4 Transform(string? raw)
    {
        if (raw is null) return Matrix4x4.Identity;
        var v = raw.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Select(F).ToArray();
        return v.Length != 12 ? throw new InvalidDataException("Transform 3MF không hợp lệ.") : new Matrix4x4(v[0], v[1], v[2], 0, v[3], v[4], v[5], 0, v[6], v[7], v[8], 0, v[9], v[10], v[11], 1);
    }
    private static float F(string s) => float.Parse(s, CultureInfo.InvariantCulture);
    private static Vector3 Checked(Vector3 v) => float.IsFinite(v.X) && float.IsFinite(v.Y) && float.IsFinite(v.Z)
        ? v : throw new InvalidDataException("Tọa độ file không hợp lệ.");

    public static void WriteStl(string path, IReadOnlyList<Triangle> triangles, float scale, Vector3 offset)
    {
        using var file = File.Create(path);
        using var writer = new BinaryWriter(file);
        writer.Write(new byte[80]); writer.Write((uint)triangles.Count);
        foreach (var triangle in triangles)
        {
            writer.Write(new byte[12]);
            foreach (var v in new[] { triangle.A, triangle.B, triangle.C })
            { var p = v * scale + offset; writer.Write(p.X); writer.Write(p.Y); writer.Write(p.Z); }
            writer.Write((ushort)0);
        }
    }

    public sealed record ModelColorRegion(
        int Index,
        string Key,
        string? RawName,
        string? HexColor,
        int TriangleCount,
        string SuggestedColorCode);

    public static IReadOnlyList<ModelColorRegion> ReadColorRegions(Stream stream, string format)
    {
        var normalized = format.TrimStart('.').ToUpperInvariant();
        if (normalized == "3MF")
            return Read3MfColorRegions(stream);
        if (normalized == "GLB")
            return ReadGlbColorRegions(stream);

        return [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];
    }

    private static IReadOnlyList<ModelColorRegion> Read3MfColorRegions(Stream stream)
    {
        using var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true);
        var entry = archive.GetEntry("3D/3dmodel.model")
            ?? archive.Entries.FirstOrDefault(e => e.FullName.EndsWith(".model", StringComparison.OrdinalIgnoreCase));
        if (entry is null || entry.Length > 100_000_000)
            throw new InvalidDataException("3MF thiếu model hoặc quá lớn.");

        var projectColors = ReadBambuProjectColors(archive);

        using var input = entry.Open();
        using var xml = XmlReader.Create(input, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, MaxCharactersInDocument = 100_000_000 });
        var doc = XDocument.Load(xml);
        var root = doc.Root ?? throw new InvalidDataException("3MF rỗng.");
        var resourcesEl = root.Elements().FirstOrDefault(e => e.Name.LocalName == "resources")
            ?? throw new InvalidDataException("3MF thiếu resources.");

        var palette = new Dictionary<(string Pid, string Pindex), (string? Name, string? Hex, bool IsTransparent)>();
        foreach (var bm in resourcesEl.Elements().Where(e => e.Name.LocalName == "basematerials"))
        {
            var pid = (string?)bm.Attribute("id") ?? "0";
            var idx = 0;
            foreach (var b in bm.Elements().Where(e => e.Name.LocalName == "base"))
            {
                var name = (string?)b.Attribute("name");
                var (hex, isTransparent) = ParseHexColor((string?)b.Attribute("displaycolor"));
                palette[(pid, idx.ToString(CultureInfo.InvariantCulture))] = (name, hex, isTransparent);
                idx++;
            }
        }

        foreach (var cg in resourcesEl.Elements().Where(e => e.Name.LocalName == "colorgroup"))
        {
            var pid = (string?)cg.Attribute("id") ?? "0";
            var idx = 0;
            foreach (var c in cg.Elements().Where(e => e.Name.LocalName == "color"))
            {
                var (hex, isTransparent) = ParseHexColor((string?)c.Attribute("color"));
                palette[(pid, idx.ToString(CultureInfo.InvariantCulture))] = (null, hex, isTransparent);
                idx++;
            }
        }

        var objects = resourcesEl.Elements()
            .Where(e => e.Name.LocalName == "object" && e.Attribute("id") is not null)
            .ToDictionary(o => (string)o.Attribute("id")!);

        var regionCounts = new SortedDictionary<string, (string Pid, string Pindex, int Count)>(StringComparer.Ordinal);
        var buildEl = root.Elements().FirstOrDefault(e => e.Name.LocalName == "build");
        foreach (var item in buildEl?.Elements().Where(e => e.Name.LocalName == "item") ?? [])
        {
            var objectId = (string?)item.Attribute("objectid");
            if (!string.IsNullOrWhiteSpace(objectId))
                VisitColorRegions(objectId, []);
        }

        if (regionCounts.Count == 0)
            return [new ModelColorRegion(1, "0000000000:0000000000", null, null, 0, "BLACK")];

        var result = new List<ModelColorRegion>(regionCounts.Count);
        var regionIndex = 0;
        foreach (var kv in regionCounts)
        {
            var (pid, pindex, count) = kv.Value;
            palette.TryGetValue((pid, pindex), out var info);
            if (info.Hex is null && int.TryParse(pindex, NumberStyles.Integer, CultureInfo.InvariantCulture, out var pIdxInt)
                && pIdxInt >= 0 && pIdxInt < projectColors.Count)
            {
                var (pHex, pTrans) = ParseHexColor(projectColors[pIdxInt]);
                info = (info.Name, pHex, pTrans);
            }

            var suggested = MatchSupportedColorCode(info.Name, info.Hex, info.IsTransparent, regionIndex);
            result.Add(new ModelColorRegion(regionIndex + 1, kv.Key, info.Name, info.Hex, count, suggested));
            regionIndex++;
        }

        return result;

        void VisitColorRegions(string id, HashSet<string> path)
        {
            if (!path.Add(id) || path.Count > 64 || !objects.TryGetValue(id, out var obj))
                throw new InvalidDataException("3MF tham chiếu component không hợp lệ.");

            var mesh = obj.Elements().FirstOrDefault(e => e.Name.LocalName == "mesh");
            if (mesh is not null)
            {
                var trianglesEl = mesh.Elements().FirstOrDefault(e => e.Name.LocalName == "triangles");
                foreach (var t in trianglesEl?.Elements().Where(e => e.Name.LocalName == "triangle") ?? [])
                {
                    var p = (string?)t.Attribute("p1") ?? (string?)obj.Attribute("pindex") ?? "0";
                    var pid = (string?)t.Attribute("pid") ?? (string?)obj.Attribute("pid") ?? "0";
                    var key = $"{pid.PadLeft(10, '0')}:{p.PadLeft(10, '0')}";
                    regionCounts[key] = regionCounts.TryGetValue(key, out var existing)
                        ? (existing.Pid, existing.Pindex, existing.Count + 1)
                        : (pid, p, 1);
                }
            }

            var componentsEl = obj.Elements().FirstOrDefault(e => e.Name.LocalName == "components");
            foreach (var c in componentsEl?.Elements().Where(e => e.Name.LocalName == "component") ?? [])
            {
                if (c.Attributes().Any(a => a.Name.LocalName == "path"))
                    throw new InvalidDataException("3MF tham chiếu model ngoài chưa được hỗ trợ.");
                var childId = (string?)c.Attribute("objectid");
                if (!string.IsNullOrWhiteSpace(childId))
                    VisitColorRegions(childId, [.. path]);
            }
        }
    }

    private static List<string> ReadBambuProjectColors(ZipArchive archive)
    {
        var entry = archive.Entries.FirstOrDefault(e =>
            e.FullName.Equals("Metadata/project_settings.config", StringComparison.OrdinalIgnoreCase));
        if (entry is null || entry.Length > 2_000_000) return [];
        try
        {
            using var s = entry.Open();
            using var doc = System.Text.Json.JsonDocument.Parse(s);
            if (doc.RootElement.TryGetProperty("filament_colour", out var arr) && arr.ValueKind == System.Text.Json.JsonValueKind.Array)
                return arr.EnumerateArray().Select(x => x.GetString() ?? "").Where(x => !string.IsNullOrWhiteSpace(x)).ToList();
        }
        catch { /* optional metadata */ }
        return [];
    }

    private static IReadOnlyList<ModelColorRegion> ReadGlbColorRegions(Stream stream)
    {
        stream.Position = 0;
        using var reader = new BinaryReader(stream, System.Text.Encoding.UTF8, leaveOpen: true);
        if (stream.Length < 20) return [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];

        var magic = reader.ReadUInt32();
        var version = reader.ReadUInt32();
        var totalLength = reader.ReadUInt32();
        if (magic != 0x46546C67 || version != 2 || totalLength < 20)
            return [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];

        var jsonLength = reader.ReadUInt32();
        var chunkType = reader.ReadUInt32();
        if (chunkType != 0x4E4F534A || jsonLength == 0 || jsonLength > 50_000_000 || 20L + jsonLength > stream.Length)
            return [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];

        var jsonBytes = reader.ReadBytes((int)jsonLength);
        using var doc = System.Text.Json.JsonDocument.Parse(jsonBytes);
        var root = doc.RootElement;
        if (!root.TryGetProperty("materials", out var materialsEl) || materialsEl.ValueKind != System.Text.Json.JsonValueKind.Array)
            return [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];

        var materials = materialsEl.EnumerateArray().ToList();
        if (materials.Count == 0)
            return [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];

        var usedIndices = new List<int>();
        if (root.TryGetProperty("meshes", out var meshesEl) && meshesEl.ValueKind == System.Text.Json.JsonValueKind.Array)
        {
            foreach (var mesh in meshesEl.EnumerateArray())
            {
                if (!mesh.TryGetProperty("primitives", out var primsEl) || primsEl.ValueKind != System.Text.Json.JsonValueKind.Array)
                    continue;
                foreach (var prim in primsEl.EnumerateArray())
                {
                    if (prim.TryGetProperty("material", out var matIdxEl) && matIdxEl.TryGetInt32(out var matIdx)
                        && matIdx >= 0 && matIdx < materials.Count && !usedIndices.Contains(matIdx))
                    {
                        usedIndices.Add(matIdx);
                    }
                }
            }
        }

        if (usedIndices.Count == 0)
            usedIndices.AddRange(Enumerable.Range(0, materials.Count));

        var seen = new HashSet<(string? Name, string? Hex)>();
        var regions = new List<ModelColorRegion>();
        foreach (var matIdx in usedIndices)
        {
            var mat = materials[matIdx];
            var name = mat.TryGetProperty("name", out var nameEl) ? nameEl.GetString() : null;
            string? hex = null;
            var isTransparent = false;
            if (mat.TryGetProperty("pbrMetallicRoughness", out var pbr)
                && pbr.TryGetProperty("baseColorFactor", out var factor)
                && factor.ValueKind == System.Text.Json.JsonValueKind.Array)
            {
                var floats = factor.EnumerateArray().Select(x => x.GetDouble()).ToArray();
                if (floats.Length >= 3)
                {
                    var r = Math.Clamp((int)Math.Round(floats[0] * 255), 0, 255);
                    var g = Math.Clamp((int)Math.Round(floats[1] * 255), 0, 255);
                    var b = Math.Clamp((int)Math.Round(floats[2] * 255), 0, 255);
                    hex = $"#{r:X2}{g:X2}{b:X2}";
                    if (floats.Length >= 4 && floats[3] < 0.5)
                        isTransparent = true;
                }
            }

            if (!seen.Add((name, hex))) continue;
            var idx = regions.Count;
            var suggested = MatchSupportedColorCode(name, hex, isTransparent, idx);
            regions.Add(new ModelColorRegion(idx + 1, $"glb:{matIdx}", name, hex, 0, suggested));
        }

        return regions.Count > 0 ? regions : [new ModelColorRegion(1, "0", null, null, 0, "BLACK")];
    }

    private static (string? Hex, bool IsTransparent) ParseHexColor(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return (null, false);
        var trimmed = raw.Trim();
        if (!trimmed.StartsWith('#')) trimmed = "#" + trimmed;
        if (trimmed.Length == 7 && IsHexDigits(trimmed[1..]))
            return (trimmed.ToUpperInvariant(), false);
        if (trimmed.Length == 9 && IsHexDigits(trimmed[1..]))
        {
            var alpha = int.Parse(trimmed[7..9], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            return (trimmed[..7].ToUpperInvariant(), alpha < 128);
        }
        return (null, false);

        static bool IsHexDigits(string s) => s.All(c => Uri.IsHexDigit(c));
    }

    public static string MatchSupportedColorCode(string? rawName, string? hexColor, bool isTransparent, int fallbackIndex = 0)
    {
        if (isTransparent) return "TRANSPARENT";

        if (!string.IsNullOrWhiteSpace(rawName))
        {
            var normalized = new string(rawName.Trim().ToUpperInvariant()
                .Where(c => c is not (' ' or '_' or '-')).ToArray());
            var byName = normalized switch
            {
                "BLACK" or "DEN" or "ĐEN" => "BLACK",
                "WHITE" or "TRANG" or "TRẮNG" => "WHITE",
                "SIGNALRED" or "RED" or "DO" or "ĐỎ" or "CRIMSON" => "SIGNALRED",
                "BLUE" or "XANHDUONG" or "NAVY" or "CYAN" => "BLUE",
                "GREEN" or "XANHLA" or "LIME" => "GREEN",
                "YELLOW" or "VANG" or "VÀNG" or "GOLD" => "YELLOW",
                "ORANGE" or "CAM" => "ORANGE",
                "GREY" or "GRAY" or "XAM" or "XÁM" or "SILVER" => "GREY",
                "TRANSPARENT" or "CLEAR" or "TRONGSUOT" or "TRONGSUỐT" => "TRANSPARENT",
                _ => null
            };
            if (byName is not null) return byName;
        }

        if (!string.IsNullOrWhiteSpace(hexColor) && hexColor.Length == 7 && hexColor[0] == '#')
        {
            var r = int.Parse(hexColor[1..3], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            var g = int.Parse(hexColor[3..5], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            var b = int.Parse(hexColor[5..7], NumberStyles.HexNumber, CultureInfo.InvariantCulture);

            (string Code, int R, int G, int B)[] palette =
            [
                ("BLACK", 0, 0, 0),
                ("WHITE", 255, 255, 255),
                ("SIGNALRED", 255, 0, 0),
                ("BLUE", 0, 0, 255),
                ("GREEN", 0, 160, 0),
                ("YELLOW", 255, 255, 0),
                ("ORANGE", 255, 128, 0),
                ("GREY", 128, 128, 128),
            ];

            return palette.OrderBy(p =>
            {
                var dr = r - p.R;
                var dg = g - p.G;
                var db = b - p.B;
                return dr * dr + dg * dg + db * db;
            }).First().Code;
        }

        string[] fallbackCycle = ["BLACK", "WHITE", "BLUE", "SIGNALRED", "GREEN", "YELLOW", "ORANGE", "GREY"];
        return fallbackCycle[Math.Abs(fallbackIndex) % fallbackCycle.Length];
    }
}
