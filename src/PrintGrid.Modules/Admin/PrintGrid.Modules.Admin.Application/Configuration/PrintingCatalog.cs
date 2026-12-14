using System.Text.Json;
using MediatR;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Admin.Domain.Repositories;
using PrintGrid.Modules.Customer.Application.Quotes;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.Modules.Admin.Application.Configuration;

public sealed record PrintingMaterialDto(string Code, string Name, string FamilyCode,
    string? Variant, string? Brand, string? Description, bool IsOrderable, IReadOnlyList<string>? AvailableColorCodes);
public sealed record PrintingColorDto(string Code, string Label, string Hex);
public sealed record PrintingCatalogDto(IReadOnlyList<PrintingMaterialDto> Materials, IReadOnlyList<PrintingColorDto> Colors);
public sealed record GetPrintingCatalogQuery : IRequest<PrintingCatalogDto>;

public sealed class PrintingCatalogHandler(IAdminConfigurationRepository repository, ICommercialPolicyProvider pricing)
    : IRequestHandler<GetPrintingCatalogQuery, PrintingCatalogDto>
{
    public async Task<PrintingCatalogDto> Handle(GetPrintingCatalogQuery request, CancellationToken cancellationToken)
    {
        var items = await repository.GetCatalogAsync(null, true, cancellationToken);
        var rates = (await pricing.GetActiveAsync(cancellationToken)).Pricing;
        var materials = items.Where(x => x.CatalogType == SharedCatalogTypes.Material).ToList();
        bool Orderable(string code) => rates.PricePerGram.GetValueOrDefault(code) > 0
            && rates.DensityGramsPerCm3.GetValueOrDefault(code) > 0;
        var result = materials.Where(x => !x.IsDeprecated).Select(x =>
        {
            using var properties = JsonDocument.Parse(x.PropertiesJson);
            return new PrintingMaterialDto(x.Code, x.Name,
                Text(properties.RootElement, "familyCode")?.Trim().ToUpperInvariant() ?? MaterialFamilies.FromCode(x.Code),
                Text(properties.RootElement, "variant"), Text(properties.RootElement, "brand"), x.Description, Orderable(x.Code),
                ColorCodes(properties.RootElement));
        }).ToList();
        // Preserve older installations whose active pricing predates the shared catalogue.
        var catalogCodes = materials.Select(x => x.Code).ToHashSet(StringComparer.OrdinalIgnoreCase);
        result.AddRange(rates.PricePerGram.Keys.Where(code => !catalogCodes.Contains(code)).Select(code =>
            new PrintingMaterialDto(code, code, MaterialFamilies.FromCode(code), null, null, null, Orderable(code), null)));
        var colors = items.Where(x => x.CatalogType == SharedCatalogTypes.Color && !x.IsDeprecated).Select(x =>
        {
            using var properties = JsonDocument.Parse(x.PropertiesJson);
            return new PrintingColorDto(MaterialColorCodes.Normalize(x.Code), x.Name, Text(properties.RootElement, "hex") ?? "#808080");
        }).ToList();
        return new(result.OrderBy(x => x.FamilyCode).ThenBy(x => x.Name).ToList(), colors);
    }

    private static string? Text(JsonElement properties, string key) =>
        properties.ValueKind == JsonValueKind.Object && properties.TryGetProperty(key, out var value)
        && value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString()) ? value.GetString() : null;

    private static IReadOnlyList<string>? ColorCodes(JsonElement properties) =>
        properties.ValueKind == JsonValueKind.Object && properties.TryGetProperty("availableColorCodes", out var colors)
        && colors.ValueKind == JsonValueKind.Array
            ? colors.EnumerateArray().Where(color => color.ValueKind == JsonValueKind.String)
                .Select(color => MaterialColorCodes.Normalize(color.GetString()!)).ToList() : null;
}
