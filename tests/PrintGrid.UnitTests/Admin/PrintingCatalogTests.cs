using NSubstitute;
using PrintGrid.Modules.Admin.Application.Configuration;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Admin.Domain.Repositories;
using PrintGrid.Modules.Customer.Application.Quotes;

namespace PrintGrid.UnitTests.Admin;

public sealed class PrintingCatalogTests
{
    [Fact]
    public async Task Catalog_KeepsVariantsAndBrandsSeparateAndOnlyOpensConfiguredRates()
    {
        var repository = Substitute.For<IAdminConfigurationRepository>();
        repository.GetCatalogAsync(null, true, Arg.Any<CancellationToken>()).Returns([
            Material("PLA", "{}"),
            Material("ESUN-SILK", """{"familyCode":"PLA","variant":"Silk","brand":"eSUN","availableColorCodes":["GOLD","BLACK"]}"""),
            Material("PETG-HF", "{}"),
            Material("PLA-OLD", "{}", true),
            SharedCatalogItem.Create("Color", "GREY", 1, "Xám", null, null, false,
                """{"hex":"#999999"}""", false, Guid.NewGuid())
        ]);
        var rates = PricingParameterSet.Active with
        {
            PricePerGram = new Dictionary<string, decimal> { ["PLA"] = 470, ["ESUN-SILK"] = 600, ["PLA-OLD"] = 300, ["ABS"] = 520 },
            DensityGramsPerCm3 = new Dictionary<string, decimal> { ["PLA"] = 1.24m, ["ESUN-SILK"] = 1.25m, ["PLA-OLD"] = 1.24m, ["ABS"] = 1.04m }
        };
        var pricing = Substitute.For<ICommercialPolicyProvider>();
        pricing.GetActiveAsync(Arg.Any<CancellationToken>()).Returns(new CommercialPolicy(rates, 300000, 48, new()));

        var catalog = await new PrintingCatalogHandler(repository, pricing).Handle(new(), CancellationToken.None);

        catalog.Materials.Should().HaveCount(4);
        var silk = catalog.Materials.Single(x => x.Code == "ESUN-SILK");
        silk.FamilyCode.Should().Be("PLA");
        silk.Variant.Should().Be("Silk");
        silk.Brand.Should().Be("eSUN");
        silk.IsOrderable.Should().BeTrue();
        silk.AvailableColorCodes.Should().Equal("GOLD", "BLACK");
        catalog.Materials.Single(x => x.Code == "PLA").AvailableColorCodes.Should().BeNull();
        catalog.Materials.Single(x => x.Code == "PETG-HF").FamilyCode.Should().Be("PETG");
        catalog.Materials.Single(x => x.Code == "PETG-HF").IsOrderable.Should().BeFalse();
        catalog.Materials.Should().NotContain(x => x.Code == "PLA-OLD");
        catalog.Materials.Single(x => x.Code == "ABS").IsOrderable.Should().BeTrue();
        catalog.Colors.Single().Code.Should().Be("GRAY");
        catalog.Colors.Single().Hex.Should().Be("#999999");
    }

    [Fact]
    public async Task Catalog_RequiresDensityForEachVariantWithoutFallingBackToItsFamily()
    {
        var repository = Substitute.For<IAdminConfigurationRepository>();
        repository.GetCatalogAsync(null, true, Arg.Any<CancellationToken>()).Returns([]);
        var rates = PricingParameterSet.Active with
        {
            PricePerGram = new Dictionary<string, decimal> { ["PLA-SILK"] = 600 },
            DensityGramsPerCm3 = new Dictionary<string, decimal> { ["PLA"] = 1.24m }
        };
        var pricing = Substitute.For<ICommercialPolicyProvider>();
        pricing.GetActiveAsync(Arg.Any<CancellationToken>()).Returns(new CommercialPolicy(rates, 300000, 48, new()));
        var catalog = await new PrintingCatalogHandler(repository, pricing).Handle(new(), CancellationToken.None);
        catalog.Materials.Single().IsOrderable.Should().BeFalse();
    }

    private static SharedCatalogItem Material(string code, string properties, bool deprecated = false) =>
        SharedCatalogItem.Create("Material", code, 1, code, null, 600m, false, properties, deprecated, Guid.NewGuid());
}
