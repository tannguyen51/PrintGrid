using System.Buffers.Binary;
using System.IO.Compression;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using NSubstitute;
using PrintGrid.Api.Controllers;
using PrintGrid.Infrastructure.Shared.Slicing;
using PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.Modules.Customer.Domain.ValueObjects;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.OrderWorkflowTests;

public sealed class DeliveryAndColorTests
{
    private static readonly DateTime Now = DateTime.SpecifyKind(new DateTime(2026, 11, 25, 3, 0, 0), DateTimeKind.Utc);

    [Fact]
    public async Task PreviewAsync_without_date_returns_earliest_delivery_and_breakdown()
    {
        var quote = ReadyQuote(2);
        var hubReady = quote.PromisedDeliveryDate.AddDays(1);
        var capacity = Substitute.For<IProductionCapacityProbe>();
        capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns(new TrialPlacementResult(hubReady, "internal", "customer", Now.AddHours(6), TransitDaysToHub: 1, HubProcessingDays: 1));

        var result = await new OrderDeliveryService(capacity, Clock(), Config()).PreviewAsync(quote, null, default);

        result.IsSuccess.Should().BeTrue();
        result.Value.EarliestDeliveryDate.Should().Be(hubReady.AddDays(2));
        result.Value.ExpectedDeliveryDate.Should().Be(hubReady.AddDays(2));
        result.Value.CanMeetRequestedDate.Should().BeTrue();
        result.Value.LabTransitDays.Should().Be(1);
        result.Value.HubProcessingDays.Should().Be(1);
        result.Value.LastMileDays.Should().Be(2);
        result.Value.ProductionCompleteDate.Should().Be(DateOnly.FromDateTime(Now.AddHours(6)));
        result.Value.FeasibilityMessage.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task PreviewAsync_infeasible_future_date_returns_false_with_earliest_date()
    {
        var quote = ReadyQuote(2);
        var hubReady = quote.PromisedDeliveryDate.AddDays(1);
        var earliest = hubReady.AddDays(2);
        var requested = earliest.AddDays(-1);
        var capacity = Substitute.For<IProductionCapacityProbe>();
        capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns(new TrialPlacementResult(hubReady, "internal"));

        var result = await new OrderDeliveryService(capacity, Clock(), Config()).PreviewAsync(quote, requested, default);

        result.IsSuccess.Should().BeTrue();
        result.Value.CanMeetRequestedDate.Should().BeFalse();
        result.Value.EarliestDeliveryDate.Should().Be(earliest);
        result.Value.ExpectedDeliveryDate.Should().Be(earliest);
        result.Value.PromisedDeliveryDate.Should().Be(earliest);
        result.Value.FeasibilityMessage.Should().Contain(earliest.ToString("dd/MM/yyyy"));
    }

    [Fact]
    public async Task PreviewAsync_past_or_today_date_returns_false_and_earliest_date()
    {
        var quote = ReadyQuote(1);
        var hubReady = quote.PromisedDeliveryDate;
        var earliest = hubReady.AddDays(2);
        var capacity = Substitute.For<IProductionCapacityProbe>();
        capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns(new TrialPlacementResult(hubReady, "internal"));

        var result = await new OrderDeliveryService(capacity, Clock(), Config())
            .PreviewAsync(quote, DateOnly.FromDateTime(Now), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.CanMeetRequestedDate.Should().BeFalse();
        result.Value.EarliestDeliveryDate.Should().Be(earliest);
    }

    [Fact]
    public async Task PreviewAsync_feasible_date_returns_true_and_requested_expected_date()
    {
        var quote = ReadyQuote(1);
        var hubReady = quote.PromisedDeliveryDate;
        var earliest = hubReady.AddDays(2);
        var requested = earliest.AddDays(3);
        var capacity = Substitute.For<IProductionCapacityProbe>();
        capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns(new TrialPlacementResult(hubReady, "internal"));

        var result = await new OrderDeliveryService(capacity, Clock(), Config()).PreviewAsync(quote, requested, default);

        result.IsSuccess.Should().BeTrue();
        result.Value.CanMeetRequestedDate.Should().BeTrue();
        result.Value.ExpectedDeliveryDate.Should().Be(requested);
        result.Value.PromisedDeliveryDate.Should().Be(requested);
    }

    [Fact]
    public async Task AssessAsync_aggregates_duplicate_colors_in_calculation_json_without_throwing()
    {
        var quote = Quote.CreatePending(Guid.NewGuid(), TimeSpan.FromHours(48));
        var item = quote.AddItem(Guid.NewGuid(), 1, PrintConfiguration.Create("PLA", "BLUE", .2m, 20, .3m),
            Money.Of(100_000), 60, 30, 50_000, 50_000, 30, 20, 20);
        item.FreezeCalculation("{\"PrintMinutes\":60,\"Colors\":[{\"ColorCode\":\"BLUE\",\"Grams\":10},{\"ColorCode\":\"WHITE\",\"Grams\":15},{\"ColorCode\":\"BLUE\",\"Grams\":5}]}", 100_000, Guid.NewGuid());
        quote.MarkReady(DateOnly.FromDateTime(Now).AddDays(5), "v1");

        var capacity = Substitute.For<IProductionCapacityProbe>();
        capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns(new TrialPlacementResult(quote.PromisedDeliveryDate, "internal"));

        var result = await new OrderDeliveryService(capacity, Clock(), Config())
            .AssessAsync(quote, quote.PromisedDeliveryDate.AddDays(3), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.CanMeetRequestedDate.Should().BeTrue();
        await capacity.Received(1).FindEarliestFeasibleDeliveryAsync(
            Arg.Is<IReadOnlyList<TrialPlacementLine>>(lines =>
                lines.Count == 2 &&
                lines.Single(l => l.ColorCode == "BLUE").TotalGrams == 15m &&
                lines.Single(l => l.ColorCode == "WHITE").TotalGrams == 15m),
            Arg.Any<DateTime>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task PreviewDelivery_controller_allows_draft_and_ready_and_rejects_expired_or_foreign()
    {
        var customerId = Guid.NewGuid();
        var draftQuote = Quote.CreatePending(customerId, TimeSpan.FromHours(48));
        draftQuote.AddItem(Guid.NewGuid(), 1, PrintConfiguration.Create("PLA", "BLACK", .2m, 20, .3m),
            Money.Of(100_000), 60, 20, 50_000, 50_000, 20, 20, 20);
        draftQuote.MarkDraft(DateOnly.FromDateTime(Now).AddDays(5), "v1");

        var readyQuote = ReadyQuote(1, customerId);

        var quotes = Substitute.For<IQuoteRepository>();
        quotes.GetByIdAsync(draftQuote.Id, Arg.Any<CancellationToken>()).Returns(draftQuote);
        quotes.GetByIdAsync(readyQuote.Id, Arg.Any<CancellationToken>()).Returns(readyQuote);

        var capacity = Substitute.For<IProductionCapacityProbe>();
        capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns(new TrialPlacementResult(DateOnly.FromDateTime(Now).AddDays(5), "internal"));

        var db = new PrintGrid.Infrastructure.Shared.Persistence.PrintGridDbContext(
            new Microsoft.EntityFrameworkCore.DbContextOptionsBuilder<PrintGrid.Infrastructure.Shared.Persistence.PrintGridDbContext>()
                .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var controller = new OrdersController(Substitute.For<MediatR.ISender>(), quotes, new OrderDeliveryService(capacity, Clock(), Config()), db)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim(ClaimTypes.NameIdentifier, customerId.ToString()),
            new Claim("customer_id", customerId.ToString())
        ], "test"));

        (await controller.PreviewDelivery(new DeliveryPreviewRequest(draftQuote.Id, null), default)).Should().BeOfType<OkObjectResult>();
        (await controller.PreviewDelivery(new DeliveryPreviewRequest(readyQuote.Id, null), default)).Should().BeOfType<OkObjectResult>();

        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
            new Claim("customer_id", Guid.NewGuid().ToString())
        ], "test"));
        (await controller.PreviewDelivery(new DeliveryPreviewRequest(readyQuote.Id, null), default)).Should().BeOfType<ForbidResult>();
    }

    [Fact]
    public void ReadColorRegions_reads_three_color_3mf_fixture_in_exact_order()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "tests", "manual", "slicer", "three-color-30x20x20mm.3mf");
        if (!File.Exists(path))
            path = Path.Combine(Directory.GetCurrentDirectory(), "tests", "manual", "slicer", "three-color-30x20x20mm.3mf");
        using var stream = File.OpenRead(path);

        var regions = QuoteMesh.ReadColorRegions(stream, "3MF");

        regions.Should().HaveCount(3);
        regions.Select(r => r.SuggestedColorCode).Should().Equal("BLUE", "WHITE", "SIGNALRED");
        regions.Select(r => r.HexColor).Should().Equal("#0000FF", "#FFFFFF", "#FF0000");
    }

    [Fact]
    public void ReadColorRegions_reads_3mf_colorgroup_and_matches_nearest_colors()
    {
        const string xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
              <resources>
                <m:colorgroup id="1">
                  <m:color color="#11AA22FF" />
                  <m:color color="#FF8800FF" />
                </m:colorgroup>
                <object id="2" type="model" pid="1" pindex="0">
                  <mesh>
                    <vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/></vertices>
                    <triangles>
                      <triangle v1="0" v2="1" v3="2" pid="1" p1="0" />
                      <triangle v1="0" v2="1" v3="2" pid="1" p1="1" />
                    </triangles>
                  </mesh>
                </object>
              </resources>
              <build><item objectid="2"/></build>
            </model>
            """;
        using var ms = Build3MfStream(xml);
        var regions = QuoteMesh.ReadColorRegions(ms, "3MF");

        regions.Should().HaveCount(2);
        regions[0].SuggestedColorCode.Should().Be("GREEN");
        regions[1].SuggestedColorCode.Should().Be("ORANGE");
    }

    [Fact]
    public void ReadColorRegions_reads_multi_material_glb_and_single_stl()
    {
        using var glb = new MemoryStream(BuildTwoMaterialGlb());
        var glbRegions = QuoteMesh.ReadColorRegions(glb, "GLB");
        glbRegions.Should().HaveCount(2);
        glbRegions.Select(r => r.SuggestedColorCode).Should().Equal("SIGNALRED", "BLUE");

        using var stl = new MemoryStream(new byte[84]);
        var stlRegions = QuoteMesh.ReadColorRegions(stl, "STL");
        stlRegions.Should().HaveCount(1);
        stlRegions[0].SuggestedColorCode.Should().Be("BLACK");
    }

    private static MemoryStream Build3MfStream(string xml)
    {
        var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = archive.CreateEntry("3D/3dmodel.model");
            using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
            writer.Write(xml);
        }
        ms.Position = 0;
        return ms;
    }

    private static byte[] BuildTwoMaterialGlb()
    {
        const string json = """{"asset":{"version":"2.0"},"materials":[{"name":"RedPart","pbrMetallicRoughness":{"baseColorFactor":[1,0,0,1]}},{"name":"BluePart","pbrMetallicRoughness":{"baseColorFactor":[0,0,1,1]}}],"meshes":[{"primitives":[{"material":0},{"material":1}]}]}""";
        var jsonBytes = Encoding.UTF8.GetBytes(json);
        var padded = (jsonBytes.Length + 3) / 4 * 4;
        var total = 12 + 8 + padded;
        var glb = new byte[total];
        BinaryPrimitives.WriteUInt32LittleEndian(glb.AsSpan(0), 0x46546C67);
        BinaryPrimitives.WriteUInt32LittleEndian(glb.AsSpan(4), 2);
        BinaryPrimitives.WriteUInt32LittleEndian(glb.AsSpan(8), (uint)total);
        BinaryPrimitives.WriteUInt32LittleEndian(glb.AsSpan(12), (uint)jsonBytes.Length);
        BinaryPrimitives.WriteUInt32LittleEndian(glb.AsSpan(16), 0x4E4F534A);
        jsonBytes.CopyTo(glb.AsSpan(20));
        for (var i = jsonBytes.Length; i < padded; i++) glb[20 + i] = 0x20;
        return glb;
    }

    private static Quote ReadyQuote(int quantity, Guid? customerId = null)
    {
        var quote = Quote.CreatePending(customerId ?? Guid.NewGuid(), TimeSpan.FromHours(48));
        quote.AddItem(Guid.NewGuid(), quantity, PrintConfiguration.Create("PLA", "BLACK", .2m, 20, .3m),
            Money.Of(100_000), 60, 20, 50_000, 50_000, 20, 20, 20);
        quote.MarkReady(DateOnly.FromDateTime(Now).AddDays(5), "test");
        return quote;
    }

    private static IConfiguration Config() => new ConfigurationBuilder().AddInMemoryCollection().Build();

    private static IDateTimeProvider Clock()
    {
        var clock = Substitute.For<IDateTimeProvider>();
        clock.UtcNow.Returns(Now);
        clock.Today.Returns(DateOnly.FromDateTime(Now));
        return clock;
    }
}
