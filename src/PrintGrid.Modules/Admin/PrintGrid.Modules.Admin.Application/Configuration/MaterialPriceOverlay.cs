using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Customer.Application.Quotes;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.Modules.Admin.Application.Configuration;

/// <summary>Combines current material revisions with the legacy material values in a commercial policy.</summary>
public static class MaterialPriceOverlay
{
    public static PricingParameterSet Apply(PricingParameterSet commercial, IEnumerable<SharedCatalogItem> catalog)
    {
        var materials = catalog.Where(item => item.CatalogType == SharedCatalogTypes.Material).ToList();
        if (materials.Count == 0) return commercial;

        var rates = new Dictionary<string, decimal>(commercial.PricePerGram, StringComparer.OrdinalIgnoreCase);
        var densities = new Dictionary<string, decimal>(commercial.DensityGramsPerCm3, StringComparer.OrdinalIgnoreCase);
        var colors = new Dictionary<string, decimal>(commercial.ColorPricePerKg ?? new Dictionary<string, decimal>(), StringComparer.OrdinalIgnoreCase);
        foreach (var item in materials)
        {
            if (item.IsDeprecated)
            {
                rates.Remove(item.Code);
                densities.Remove(item.Code);
                RemoveColors(colors, item.Code);
                continue;
            }

            using var document = JsonDocument.Parse(item.PropertiesJson);
            var properties = document.RootElement;
            var rate = item.UnitRate is > 0 ? item.UnitRate.Value : rates.GetValueOrDefault(item.Code);
            var density = Density(properties) ?? densities.GetValueOrDefault(item.Code);
            if (rate <= 0 || density <= 0)
            {
                rates.Remove(item.Code);
                densities.Remove(item.Code);
                RemoveColors(colors, item.Code);
                continue;
            }
            rates[item.Code] = rate;
            densities[item.Code] = density;

            if (properties.ValueKind != JsonValueKind.Object || !properties.TryGetProperty("colorPricePerKg", out var colorPrices)
                || colorPrices.ValueKind != JsonValueKind.Object) continue;
            RemoveColors(colors, item.Code);
            foreach (var color in colorPrices.EnumerateObject())
                if (color.Value.ValueKind == JsonValueKind.Number && color.Value.TryGetDecimal(out var price) && price > 0)
                    colors[$"{item.Code}:{MaterialColorCodes.Normalize(color.Name)}"] = price;
        }

        var versionSource = new StringBuilder(commercial.Version);
        foreach (var (code, rate) in rates.OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase))
            versionSource.Append('|').Append(code).Append('=').Append(rate.ToString("G29", CultureInfo.InvariantCulture))
                .Append('@').Append(densities[code].ToString("G29", CultureInfo.InvariantCulture));
        foreach (var (key, rate) in colors.OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase))
            versionSource.Append('|').Append(key).Append('=').Append(rate.ToString("G29", CultureInfo.InvariantCulture));
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(versionSource.ToString()));
        // Quote.PricingVersion is limited to 16 characters. The quote also freezes its full calculation.
        var version = $"p{Convert.ToHexString(hash)[..12].ToLowerInvariant()}";
        return commercial with { Version = version, PricePerGram = rates, DensityGramsPerCm3 = densities, ColorPricePerKg = colors };
    }

    private static decimal? Density(JsonElement properties) =>
        properties.ValueKind == JsonValueKind.Object && properties.TryGetProperty("density", out var value)
        && value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var density) && density > 0 ? density : null;

    private static void RemoveColors(IDictionary<string, decimal> colors, string materialCode)
    {
        foreach (var key in colors.Keys.Where(key => key.StartsWith($"{materialCode}:", StringComparison.OrdinalIgnoreCase)).ToList())
            colors.Remove(key);
    }
}
