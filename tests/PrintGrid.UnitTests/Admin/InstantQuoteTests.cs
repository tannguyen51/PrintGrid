using NSubstitute;
using PrintGrid.Modules.Admin.Application.Pricing;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Admin.Domain.Repositories;
using PrintGrid.Modules.Customer.Application.Quotes;

namespace PrintGrid.UnitTests.Admin;

/// <summary>Guest instant quote: reference prices from the active parameter set, per material.</summary>
public sealed class InstantQuoteTests
{
    private static InstantQuoteQueryHandler Handler()
    {
        var repository = Substitute.For<IAdminConfigurationRepository>();
        repository.GetCatalogAsync(SharedCatalogTypes.Material, false, Arg.Any<CancellationToken>())
            .Returns(Array.Empty<SharedCatalogItem>());
        return new InstantQuoteQueryHandler(repository, new DefaultCommercialPolicyProvider());
    }

    [Fact]
    public async Task Every_priced_material_gets_a_unit_and_quantity_range_from_the_shared_formula()
    {
        var result = await Handler().Handle(new GetInstantQuoteQuery(50m, 120, 0.2m, 30, 4), default);

        result.Quantity.Should().Be(4);
        result.Materials.Select(m => m.Code).Should().BeEquivalentTo(PricingParameterSet.Active.PricePerGram.Keys);
        foreach (var material in result.Materials)
        {
            var exact = QuotePricing.PriceLine(PricingParameterSet.Active, 50m, 120, 30, material.Code, 0.2m).UnitPrice;
            material.UnitPrice.From.Should().BeLessThanOrEqualTo(exact);
            material.UnitPrice.To.Should().BeGreaterThanOrEqualTo(exact);
            material.TotalPrice.From.Should().BeLessThanOrEqualTo(exact * 4);
            material.TotalPrice.To.Should().BeGreaterThanOrEqualTo(exact * 4);
        }
        result.Materials.Where(m => !m.IsPremium).Select(m => m.UnitPrice.From).Should().BeInAscendingOrder();
    }

    [Fact]
    public async Task Denser_infill_uses_more_material()
    {
        var sparse = await Handler().Handle(new GetInstantQuoteQuery(50m, 120, 0.2m, 10, 1), default);
        var solid = await Handler().Handle(new GetInstantQuoteQuery(50m, 120, 0.2m, 100, 1), default);

        var pla = (sparse.Materials.Single(m => m.Code == "PLA"), solid.Materials.Single(m => m.Code == "PLA"));
        pla.Item2.EstimatedGrams.Should().BeGreaterThan(pla.Item1.EstimatedGrams);
        pla.Item2.UnitPrice.To.Should().BeGreaterThanOrEqualTo(pla.Item1.UnitPrice.To);
    }
}
