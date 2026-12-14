using PrintGrid.Modules.Admin.Application.Configuration;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Customer.Application.Quotes;

namespace PrintGrid.UnitTests.Admin;

public sealed class MaterialPriceOverlayTests
{
    [Fact]
    public void CurrentMaterialRevisionsOverrideLegacyPricesWithoutChangingCommercialFactors()
    {
        var commercial = PricingParameterSet.Active with
        {
            Version = "commercial-v4",
            PricePerGram = new Dictionary<string, decimal> { ["PLA"] = 470m, ["ABS"] = 520m, ["LEGACY"] = 600m },
            DensityGramsPerCm3 = new Dictionary<string, decimal> { ["PLA"] = 1.24m, ["ABS"] = 1.04m, ["LEGACY"] = 1.2m },
            ColorPricePerKg = new Dictionary<string, decimal> { ["PLA:GOLD"] = 500_000m, ["ABS:BLACK"] = 550_000m },
            PricePerPrintHour = 123_000m,
            FailureRate = .12m
        };
        var catalog = new[]
        {
            Material("PLA", 2, 700m, """{"density":1.33,"colorPricePerKg":{"GOLD":800000,"BLACK":720000}}"""),
            Material("PETG-HF", 1, 850m, """{"density":1.27}"""),
            Material("ABS", 2, 520m, "{}", deprecated: true)
        };

        var effective = MaterialPriceOverlay.Apply(commercial, catalog);

        effective.PricePerGram.Should().Contain(new KeyValuePair<string, decimal>("PLA", 700m));
        effective.PricePerGram.Should().Contain(new KeyValuePair<string, decimal>("PETG-HF", 850m));
        effective.DensityGramsPerCm3["PLA"].Should().Be(1.33m);
        effective.PricePerGram.Should().NotContainKey("ABS");
        effective.ColorPricePerKg.Should().Contain(new KeyValuePair<string, decimal>("PLA:GOLD", 800_000m));
        effective.ColorPricePerKg.Should().Contain(new KeyValuePair<string, decimal>("PLA:BLACK", 720_000m));
        effective.ColorPricePerKg.Should().NotContainKey("ABS:BLACK");
        effective.PricePerGram["LEGACY"].Should().Be(600m);
        effective.PricePerPrintHour.Should().Be(123_000m);
        effective.FailureRate.Should().Be(.12m);
        commercial.PricePerGram["PLA"].Should().Be(470m);
        effective.Version.Should().HaveLength(13);
        MaterialPriceOverlay.Apply(commercial, catalog).Version.Should().Be(effective.Version);
        MaterialPriceOverlay.Apply(commercial, [Material("PLA", 3, 701m, """{"density":1.33}""")]).Version
            .Should().NotBe(effective.Version);
    }

    [Fact]
    public void IncompleteMaterialDoesNotOpenAQuoteAndLegacyColorPriceSurvivesWithoutAnOverride()
    {
        var commercial = PricingParameterSet.Active with
        {
            ColorPricePerKg = new Dictionary<string, decimal> { ["PLA:RED"] = 550_000m }
        };
        var effective = MaterialPriceOverlay.Apply(commercial,
            [Material("PLA", 2, 600m, """{"density":1.24}"""), Material("NEW", 1, 900m, "{}")]);
        effective.ColorPricePerKg!["PLA:RED"].Should().Be(550_000m);
        effective.PricePerGram.Should().NotContainKey("NEW");
    }

    private static SharedCatalogItem Material(string code, int revision, decimal rate, string properties, bool deprecated = false) =>
        SharedCatalogItem.Create(SharedCatalogTypes.Material, code, revision, code, null, rate, false,
            properties, deprecated, Guid.NewGuid());
}
