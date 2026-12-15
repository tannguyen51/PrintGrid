using MediatR;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Admin.Domain.Repositories;
using PrintGrid.Modules.Customer.Application.Quotes;

namespace PrintGrid.Modules.Admin.Application.Pricing;

/// <summary>
/// Public pricing surface (FR-CUST-015). Two tiers over the SAME parameter set:
/// anonymous callers get computed ranges, customers get the exact table.
/// </summary>
public sealed record PublicPricingDto(
    string Version,
    DateTime? EffectiveAtUtc,
    decimal ReferenceVolumeCm3,
    decimal ReferenceHeightMm,
    decimal ReferenceInfillPercent,
    int ReferenceBaseMinutes,
    IReadOnlyList<PublicMaterialPriceDto> Materials);

public sealed record PublicMaterialPriceDto(
    string Code,
    string Name,
    string? Description,
    bool IsPremium,
    Samples.PublicPriceRangeDto PriceRange);

public sealed record PricingDetailDto(
    string Version,
    DateTime? EffectiveAtUtc,
    decimal PricePerPrintHour,
    decimal ReferenceVolumeCm3,
    decimal ReferenceHeightMm,
    decimal ReferenceInfillPercent,
    int ReferenceBaseMinutes,
    IReadOnlyDictionary<string, decimal> MaterialRates,
    IReadOnlyDictionary<string, decimal> MaterialDensities,
    IReadOnlyList<PricingLayerDto> LayerHeights,
    IReadOnlyList<PricingMaterialDto> Materials,
    PricingExampleDto? ReferenceExample);

public sealed record PricingExampleDto(
    string MaterialCode,
    decimal VolumeCm3,
    int BaseMinutes,
    int EffectiveMinutes,
    decimal LayerHeightMm,
    decimal InfillPercent,
    decimal Grams,
    decimal MaterialCost,
    decimal MachineCost,
    decimal Total);

public sealed record PricingLayerDto(decimal LayerHeightMm, decimal TimeMultiplier);

public sealed record PricingMaterialDto(
    string Code,
    string Name,
    string? Description,
    decimal UnitRatePerGram,
    decimal DensityGramsPerCm3,
    bool IsPremium);

public sealed record GetPublicPricingQuery(int ReferenceBaseMinutes) : IRequest<PublicPricingDto>;

public sealed record GetPricingDetailQuery(int ReferenceBaseMinutes) : IRequest<PricingDetailDto>;

public sealed class PricingQueryHandlers(
    IAdminConfigurationRepository repository, ICommercialPolicyProvider pricing) :
    IRequestHandler<GetPublicPricingQuery, PublicPricingDto>,
    IRequestHandler<GetPricingDetailQuery, PricingDetailDto>
{
    public async Task<PublicPricingDto> Handle(GetPublicPricingQuery request, CancellationToken cancellationToken)
    {
        var policy = await pricing.GetActiveAsync(cancellationToken);
        var set = policy.Pricing;
        var active = await repository.GetActiveConfigurationAsync(cancellationToken);
        var catalogRevisions = await repository.GetCatalogAsync(SharedCatalogTypes.Material, includeDeprecated: true, cancellationToken);
        var catalog = catalogRevisions.Where(item => !item.IsDeprecated).ToList();

        var materials = catalog
            .Where(item => set.PricePerGram.ContainsKey(item.Code))
            .OrderBy(item => item.IsPremium)
            .ThenBy(item => item.Name)
            .Select(item => new PublicMaterialPriceDto(
                item.Code, item.Name, item.Description, item.IsPremium,
                Samples.PublicPricing.Band(Samples.PublicPricing.ExactUnitPrice(
                    set, item.Code, Samples.PublicPricing.ReferenceVolumeCm3, request.ReferenceBaseMinutes))))
            .ToList();

        // An empty catalogue must still render a usable page — fall back to the engine's codes.
        if (materials.Count == 0)
        {
            materials =
            [
                .. set.PricePerGram.Keys
                    .OrderBy(code => code)
                    .Select(code => new PublicMaterialPriceDto(
                        code, code, null, false,
                        Samples.PublicPricing.Band(Samples.PublicPricing.ExactUnitPrice(
                            set, code, Samples.PublicPricing.ReferenceVolumeCm3, request.ReferenceBaseMinutes))))
            ];
        }

        return new PublicPricingDto(
            set.Version,
            EffectiveAt(active, catalogRevisions),
            Samples.PublicPricing.ReferenceVolumeCm3,
            ReferenceHeightMm,
            Samples.PublicPricing.ReferenceInfillPercent,
            request.ReferenceBaseMinutes,
            materials);
    }

    public async Task<PricingDetailDto> Handle(GetPricingDetailQuery request, CancellationToken cancellationToken)
    {
        var policy = await pricing.GetActiveAsync(cancellationToken);
        var set = policy.Pricing;
        var active = await repository.GetActiveConfigurationAsync(cancellationToken);
        var catalogRevisions = await repository.GetCatalogAsync(SharedCatalogTypes.Material, includeDeprecated: true, cancellationToken);
        var catalog = catalogRevisions.Where(item => !item.IsDeprecated).ToList();
        var catalogByCode = catalog.ToDictionary(item => item.Code, StringComparer.OrdinalIgnoreCase);

        var materials = set.PricePerGram
            .OrderBy(pair => pair.Key)
            .Select(pair =>
            {
                catalogByCode.TryGetValue(pair.Key, out var item);
                return new PricingMaterialDto(
                    pair.Key,
                    item?.Name ?? pair.Key,
                    item?.Description,
                    pair.Value,
                    set.DensityGramsPerCm3.GetValueOrDefault(pair.Key, 0m),
                    item?.IsPremium ?? false);
            })
            .ToList();

        var exampleMaterial = set.PricePerGram.ContainsKey("PLA") ? "PLA" : set.PricePerGram.Keys.FirstOrDefault();
        PricingExampleDto? example = null;
        if (exampleMaterial is null)
        {
            return new PricingDetailDto(
                set.Version,
                EffectiveAt(active, catalogRevisions),
                set.PricePerPrintHour,
                Samples.PublicPricing.ReferenceVolumeCm3,
                ReferenceHeightMm,
                Samples.PublicPricing.ReferenceInfillPercent,
                request.ReferenceBaseMinutes,
                new Dictionary<string, decimal>(set.PricePerGram, StringComparer.OrdinalIgnoreCase),
                new Dictionary<string, decimal>(set.DensityGramsPerCm3, StringComparer.OrdinalIgnoreCase),
                set.TimeMultiplierByLayer
                    .OrderByDescending(pair => pair.Key)
                    .Select(pair => new PricingLayerDto(pair.Key, pair.Value))
                    .ToList(),
                materials,
                example);
        }

        var line = QuotePricing.PriceLine(
            set, Samples.PublicPricing.ReferenceVolumeCm3, request.ReferenceBaseMinutes,
            Samples.PublicPricing.ReferenceInfillPercent, exampleMaterial,
            Samples.PublicPricing.ReferenceLayerHeightMm);

        example = new PricingExampleDto(
            exampleMaterial,
            Samples.PublicPricing.ReferenceVolumeCm3,
            request.ReferenceBaseMinutes,
            line.EffectiveMinutes,
            Samples.PublicPricing.ReferenceLayerHeightMm,
            Samples.PublicPricing.ReferenceInfillPercent,
            line.Grams,
            line.MaterialCostAmount,
            line.MachineTimeCostAmount,
            line.UnitPrice);

        return new PricingDetailDto(
            set.Version,
            EffectiveAt(active, catalogRevisions),
            set.PricePerPrintHour,
            Samples.PublicPricing.ReferenceVolumeCm3,
            ReferenceHeightMm,
            Samples.PublicPricing.ReferenceInfillPercent,
            request.ReferenceBaseMinutes,
            new Dictionary<string, decimal>(set.PricePerGram, StringComparer.OrdinalIgnoreCase),
            new Dictionary<string, decimal>(set.DensityGramsPerCm3, StringComparer.OrdinalIgnoreCase),
            [
                .. set.TimeMultiplierByLayer
                    .OrderByDescending(pair => pair.Key)
                    .Select(pair => new PricingLayerDto(pair.Key, pair.Value))
            ],
            materials,
            example);
    }

    /// <summary>Reference part the public page quotes: 50 cm³, 40 mm tall (≈ a 40 mm cube).</summary>
    public const decimal ReferenceHeightMm = 40m;

    private static DateTime? EffectiveAt(CommercialConfigurationVersion? active, IReadOnlyList<SharedCatalogItem> catalog)
    {
        var commercialAt = active?.ActivatedAtUtc ?? active?.CreatedAtUtc;
        var materialAt = catalog.Count > 0 ? catalog.Max(item => item.CreatedAtUtc) : (DateTime?)null;
        return commercialAt > materialAt ? commercialAt : materialAt;
    }
}

/// <summary>
/// Guest instant quote: a reference price for an uploaded file that was analysed in memory and
/// never stored. It uses the same active parameter set and formula as the public pricing page;
/// the binding price still comes from the logged-in slicer quote.
/// </summary>
public sealed record GetInstantQuoteQuery(
    decimal VolumeCm3,
    int BaseMinutes,
    decimal LayerHeightMm,
    int InfillPercent,
    int Quantity) : IRequest<InstantQuoteDto>;

public sealed record InstantQuoteDto(
    string PricingVersion,
    decimal LayerHeightMm,
    int InfillPercent,
    int Quantity,
    IReadOnlyList<InstantQuoteMaterialDto> Materials);

public sealed record InstantQuoteMaterialDto(
    string Code,
    string Name,
    string? Description,
    bool IsPremium,
    decimal EstimatedGrams,
    int EstimatedPrintMinutes,
    Samples.PublicPriceRangeDto UnitPrice,
    Samples.PublicPriceRangeDto TotalPrice);

public sealed class InstantQuoteQueryHandler(
    IAdminConfigurationRepository repository, ICommercialPolicyProvider pricing)
    : IRequestHandler<GetInstantQuoteQuery, InstantQuoteDto>
{
    public async Task<InstantQuoteDto> Handle(GetInstantQuoteQuery request, CancellationToken cancellationToken)
    {
        var policy = await pricing.GetActiveAsync(cancellationToken);
        var set = policy.Pricing;
        var catalog = (await repository.GetCatalogAsync(SharedCatalogTypes.Material, includeDeprecated: false, cancellationToken))
            .Where(item => !item.IsDeprecated)
            .GroupBy(item => item.Code, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);

        // Same rule as the public pricing page: only catalogue materials, unless the catalogue is empty.
        var codes = catalog.Count > 0 ? set.PricePerGram.Keys.Where(catalog.ContainsKey) : set.PricePerGram.Keys;
        var materials = codes
            .Select(code =>
            {
                catalog.TryGetValue(code, out var item);
                var line = QuotePricing.PriceLine(set, request.VolumeCm3, request.BaseMinutes,
                    request.InfillPercent, code, request.LayerHeightMm);
                return new InstantQuoteMaterialDto(
                    code, item?.Name ?? code, item?.Description, item?.IsPremium ?? false,
                    line.Grams, line.EffectiveMinutes,
                    Samples.PublicPricing.Band(line.UnitPrice),
                    Samples.PublicPricing.Band(line.UnitPrice * request.Quantity));
            })
            .OrderBy(material => material.IsPremium)
            .ThenBy(material => material.UnitPrice.From)
            .ToList();

        return new InstantQuoteDto(set.Version, request.LayerHeightMm, request.InfillPercent, request.Quantity, materials);
    }
}
