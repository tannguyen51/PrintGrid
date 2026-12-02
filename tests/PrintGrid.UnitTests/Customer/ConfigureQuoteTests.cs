using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Customer.Application.Quotes;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.Modules.Customer.Domain.ValueObjects;
using PrintGrid.Modules.Customer.Infrastructure.Persistence.Configurations;
using PrintGrid.Modules.Customer.Infrastructure.Persistence.Repositories;
using PrintGrid.SharedKernel;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.UnitTests.Customer;

public sealed class ConfigureQuoteTests
{
    private sealed class QuoteDb(DbContextOptions<PrintGridDbContext> options) : PrintGridDbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder builder)
        {
            builder.ApplyConfiguration(new QuoteConfiguration());
            builder.ApplyConfiguration(new QuoteItemConfiguration());
        }
    }

    private sealed class Setup(bool pinned = true, decimal autoLaneThreshold = 0)
    {
        public readonly Guid Customer = Guid.NewGuid(), MachineModel = Guid.NewGuid();
        public readonly IQuoteRepository Quotes = Substitute.For<IQuoteRepository>();
        public readonly IOrderRepository Orders = Substitute.For<IOrderRepository>();
        public readonly IProductionCapacityProbe Capacity = Substitute.For<IProductionCapacityProbe>();
        public readonly IUnitOfWork UnitOfWork = Substitute.For<IUnitOfWork>();
        public Quote Source = null!;
        public Quote? Saved;
        public QuotePriceBreakdown Unit = null!, Automatic = null!;
        public ConfigureQuoteCommandHandler Handler = null!;

        public Setup Initialize()
        {
            var clock = Substitute.For<IDateTimeProvider>();
            clock.UtcNow.Returns(DateTime.UtcNow);
            var rates = PricingParameterSet.Active;
            var policy = Substitute.For<ICommercialPolicyProvider>();
            policy.GetActiveAsync(Arg.Any<CancellationToken>()).Returns(new CommercialPolicy(rates, autoLaneThreshold, 48, new LabScoreParameters()));
            Automatic = SlicedQuotePricing.Calculate(rates, "PLA", 1,
                new QuoteSliceResult([new("BLUE", 10), new("WHITE", 20)], 60, PlateCount: 2, ToolChangeCount: 7), true,
                20, 30, 40) with { Requirements = new ProductionRequirements(MaxColors: 2) };
            Unit = pinned ? SlicedQuotePricing.Calculate(rates, "PLA", 1,
                new QuoteSliceResult([new("BLUE", 15), new("WHITE", 25)], 90, ProfileId: Guid.NewGuid(), ToolChangeCount: 9), true,
                20, 30, 40, pinCoefficient: 1.15m) with
                { Requirements = new ProductionRequirements(MaxColors: 2, PinnedModelId: MachineModel, PinnedModelName: "Maker X"), UnpinnedCalculation = Automatic }
                : Automatic;
            Source = Quote.CreatePending(Customer, TimeSpan.FromHours(48));
            var item = Source.AddItem(Guid.NewGuid(), 1, PrintConfiguration.Create("PLA", "BLUE", .2m, 30, .2m),
                Money.Of(Unit.TotalAmount), (int)Unit.PrintMinutes, Unit.Colors.Sum(c => c.Grams), Unit.MaterialAmount, Unit.MachineAmount, 20, 30, 40);
            item.FreezeCalculation(JsonSerializer.Serialize(Unit), Unit.TotalAmount, Guid.NewGuid());
            if (pinned) Source.SetPinnedModelContext(1.15m, MachineModel, (long)Automatic.TotalAmount, new DateOnly(2026, 12, 4));
            Source.MarkDraft(new DateOnly(2026, 12, 5), rates.Version).IsSuccess.Should().BeTrue();
            Quotes.GetByIdAsync(Source.Id, Arg.Any<CancellationToken>()).Returns(Source);
            Quotes.AddAsync(Arg.Do<Quote>(q => Saved = q), Arg.Any<CancellationToken>()).Returns(Task.CompletedTask);
            Capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
                .Returns(call => new TrialPlacementResult(new DateOnly(2026, 12, 6).AddDays(call.Arg<IReadOnlyList<TrialPlacementLine>>()[0].TotalMinutes / 100), "private machine", "HCM"));
            Handler = new(Quotes, UnitOfWork, Capacity, clock, policy, Orders);
            return this;
        }
    }

    [Theory]
    [InlineData(false, 1)]
    [InlineData(false, 4)]
    [InlineData(false, 100)]
    [InlineData(true, 1)]
    [InlineData(true, 5)]
    [InlineData(true, 100)]
    public async Task Quantity_reuses_frozen_unit_price_and_updates_work_and_order(bool pinned, int quantity)
    {
        var s = new Setup(pinned, 100_000_000).Initialize();
        var createdAt = s.Source.CreatedAt;
        var itemId = s.Source.Items.Single().Id;
        var result = await s.Handler.Handle(new(s.Customer, s.Source.Id, quantity, pinned), default);
        result.IsSuccess.Should().BeTrue();
        result.Value.TotalPrice.Should().Be(s.Unit.TotalAmount * quantity);
        result.Value.Items.Single().Quantity.Should().Be(quantity);
        result.Value.Items.Single().UnitPrice.Should().Be(s.Unit.TotalAmount);
        result.Value.Status.Should().Be(quantity >= 5 ? "Draft" : "Ready");
        result.Value.PlacementBasis.Should().BeNull();
        result.Value.PromisedDeliveryDate.Should().BeNull();
        var calculation = result.Value.Items.Single().Calculation!;
        calculation.PrintMinutes.Should().Be(s.Unit.PrintMinutes * quantity);
        calculation.Colors.Select(c => c.Grams).Should().Equal(s.Unit.Colors.Select(c => c.Grams * quantity));
        calculation.SetupAmount.Should().Be(s.Unit.SetupAmount * quantity);
        calculation.ToolChangeCount.Should().Be(s.Unit.ToolChangeCount * quantity);
        calculation.SourcePlateCount.Should().Be(s.Unit.SourcePlateCount);
        calculation.ProfileId.Should().Be(s.Unit.ProfileId);
        calculation.PricingParameters.Should().BeEquivalentTo(s.Unit.PricingParameters);
        await s.Capacity.Received().FindEarliestFeasibleDeliveryAsync(Arg.Is<IReadOnlyList<TrialPlacementLine>>(lines =>
            lines.Sum(l => l.TotalMinutes) == (int)decimal.Ceiling(s.Unit.PrintMinutes * quantity)
            && lines.All(l => l.RequiredMachineId == null && l.FrozenDuration)
            && lines[0].Requirements!.PinnedModelId == (pinned ? s.MachineModel : (Guid?)null)), Arg.Any<DateTime>(), Arg.Any<CancellationToken>());
        result.Value.Id.Should().Be(s.Source.Id);
        result.Value.CreatedAt.Should().Be(createdAt);
        result.Value.Items.Single().Id.Should().Be(itemId);
        var order = Order.CreateFromQuote(s.Source, Address.Create("1 A", "B", "C", "HCM", ""), "TEST");
        order.TotalPrice.Amount.Should().Be(result.Value.TotalPrice);
        order.Items.Single().Quantity.Should().Be(quantity);
        order.Items.Single().LineTotal.Amount.Should().Be(result.Value.TotalPrice);
        order.Items.Single().PinnedModelId.Should().Be(pinned ? s.MachineModel : null);
        s.Source.Items.Single().Quantity.Should().Be(quantity);
        s.Source.TotalPrice.Amount.Should().Be(s.Unit.TotalAmount * quantity);
        await s.Quotes.DidNotReceive().AddAsync(Arg.Any<Quote>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Switching_to_automatic_uses_its_own_frozen_profile_time_material_and_price()
    {
        var s = new Setup().Initialize();
        var result = await s.Handler.Handle(new(s.Customer, s.Source.Id, 3, false), default);
        result.IsSuccess.Should().BeTrue();
        result.Value.TotalPrice.Should().Be(s.Automatic.TotalAmount * 3);
        result.Value.IsPinnedModelQuote.Should().BeFalse();
        result.Value.Items.Single().Calculation!.PrintMinutes.Should().Be(s.Automatic.PrintMinutes * 3);
        result.Value.Items.Single().Calculation!.Requirements!.PinnedModelId.Should().BeNull();
        result.Value.Items.Single().Calculation!.PinSurchargeCoefficient.Should().Be(1);
        var pinned = await s.Handler.Handle(new(s.Customer, s.Source.Id, 3, true), default);
        pinned.IsSuccess.Should().BeTrue();
        pinned.Value.IsPinnedModelQuote.Should().BeTrue();
        pinned.Value.TotalPrice.Should().Be(s.Unit.TotalAmount * 3);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(101)]
    public async Task Invalid_quantity_is_rejected(int quantity)
    {
        var s = new Setup().Initialize();
        (await s.Handler.Handle(new(s.Customer, s.Source.Id, quantity, true), default)).IsFailure.Should().BeTrue();
        s.Saved.Should().BeNull();
    }

    [Fact]
    public async Task Another_customer_cannot_change_a_quote()
    {
        var s = new Setup().Initialize();
        var result = await s.Handler.Handle(new(Guid.NewGuid(), s.Source.Id, 2, true), default);
        result.Error.Code.Should().Be("forbidden");
        s.Saved.Should().BeNull();
    }

    [Fact]
    public async Task Unavailable_capacity_rejects_quantity_without_creating_an_orderable_quote()
    {
        var s = new Setup().Initialize();
        s.Capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
            .Returns((TrialPlacementResult?)null);
        var result = await s.Handler.Handle(new(s.Customer, s.Source.Id, 100, true), default);
        result.Error.Code.Should().Be("conflict");
        s.Saved.Should().BeNull();
    }

    [Fact]
    public async Task Submitted_quote_cannot_be_changed()
    {
        var s = new Setup().Initialize();
        s.Source.SubmitForReview().IsSuccess.Should().BeTrue();
        (await s.Handler.Handle(new(s.Customer, s.Source.Id, 2, true), default)).IsFailure.Should().BeTrue();
        s.Saved.Should().BeNull();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Quantity_changes_update_the_same_saved_quote_and_item_without_adding_history(bool pinned)
    {
        var s = new Setup(pinned).Initialize();
        await using var db = new QuoteDb(new DbContextOptionsBuilder<PrintGridDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        await db.AddAsync(s.Source);
        await db.SaveChangesAsync();
        var itemId = s.Source.Items.Single().Id;
        var createdAt = s.Source.CreatedAt;
        db.ChangeTracker.Clear();
        var quotes = new QuoteRepository(db);
        var clock = Substitute.For<IDateTimeProvider>();
        clock.UtcNow.Returns(DateTime.UtcNow);
        var handler = new ConfigureQuoteCommandHandler(quotes, new UnitOfWork(db), s.Capacity, clock,
            new DefaultCommercialPolicyProvider(), s.Orders);

        var result = await handler.Handle(new(s.Customer, s.Source.Id, 3, pinned), default);

        result.IsSuccess.Should().BeTrue();
        db.ChangeTracker.Clear();
        result.Value.Id.Should().Be(s.Source.Id);
        var updated = (await quotes.GetByIdAsync(result.Value.Id))!;
        updated.Items.Single().Quantity.Should().Be(3);
        updated.TotalPrice.Amount.Should().Be(s.Unit.TotalAmount * 3);
        updated.CreatedAt.Should().Be(createdAt);
        updated.Items.Single().Id.Should().Be(itemId);

        // Reopening the saved three-product draft must still permit increasing and decreasing quantity.
        db.ChangeTracker.Clear();
        var continued = await handler.Handle(new(s.Customer, updated.Id, 4, pinned), default);
        continued.IsSuccess.Should().BeTrue();
        continued.Value.TotalPrice.Should().Be(s.Unit.TotalAmount * 4);
        continued.Value.Items.Single().Calculation!.PrintMinutes.Should().Be(s.Unit.PrintMinutes * 4);
        continued.Value.Items.Single().UnitPrice.Should().Be(s.Unit.TotalAmount);
        db.ChangeTracker.Clear();
        var decreased = await handler.Handle(new(s.Customer, continued.Value.Id, 1, pinned), default);
        decreased.IsSuccess.Should().BeTrue();
        decreased.Value.TotalPrice.Should().Be(s.Unit.TotalAmount);
        decreased.Value.Items.Single().Calculation!.PrintMinutes.Should().Be(s.Unit.PrintMinutes);
        if (pinned)
        {
            db.ChangeTracker.Clear();
            var automatic = await handler.Handle(new(s.Customer, updated.Id, 2, false), default);
            automatic.IsSuccess.Should().BeTrue();
            automatic.Value.TotalPrice.Should().Be(s.Automatic.TotalAmount * 2);
            automatic.Value.Items.Single().Calculation!.Requirements!.PinnedModelId.Should().BeNull();
            db.ChangeTracker.Clear();
            var selectedAgain = await handler.Handle(new(s.Customer, updated.Id, 3, true), default);
            selectedAgain.IsSuccess.Should().BeTrue();
            selectedAgain.Value.TotalPrice.Should().Be(s.Unit.TotalAmount * 3);
            selectedAgain.Value.Items.Single().Calculation!.Requirements!.PinnedModelId.Should().Be(s.MachineModel);
        }
        (await db.Set<Quote>().CountAsync()).Should().Be(1);
        (await db.Set<QuoteItem>().CountAsync()).Should().Be(1);
        (await quotes.GetByCustomerAsync(s.Customer)).Should().ContainSingle();
    }

    [Fact]
    public async Task Quantity_edit_rechecks_approval_without_extending_existing_expiry()
    {
        var s = new Setup(autoLaneThreshold: 100_000_000).Initialize();
        var first = await s.Handler.Handle(new(s.Customer, s.Source.Id, 1, true), default);
        first.Value.Status.Should().Be("Ready");
        var expiresAt = first.Value.ExpiresAt;
        var increased = await s.Handler.Handle(new(s.Customer, s.Source.Id, 5, true), default);
        increased.Value.Status.Should().Be("Draft");
        increased.Value.AutoApproved.Should().BeFalse();
        var decreased = await s.Handler.Handle(new(s.Customer, s.Source.Id, 1, true), default);
        decreased.Value.Status.Should().Be("Ready");
        decreased.Value.ExpiresAt.Should().Be(expiresAt);
        decreased.Value.Id.Should().Be(first.Value.Id);
    }

    [Fact]
    public async Task A_quote_already_used_by_an_order_cannot_be_changed_in_place()
    {
        var s = new Setup().Initialize();
        var order = Order.CreateFromQuote(s.Source, Address.Create("1 A", "B", "C", "HCM", ""), "TEST");
        s.Orders.GetByQuoteIdAsync(s.Source.Id, Arg.Any<CancellationToken>()).Returns(order);
        var result = await s.Handler.Handle(new(s.Customer, s.Source.Id, 3, true), default);
        result.Error.Code.Should().Be("conflict");
        s.Source.Items.Single().Quantity.Should().Be(1);
        await s.UnitOfWork.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Each_option_retains_its_own_quantity_and_only_the_selected_option_becomes_order_quantity()
    {
        var s = new Setup().Initialize();
        await using var db = new QuoteDb(new DbContextOptionsBuilder<PrintGridDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        await db.AddAsync(s.Source);
        await db.SaveChangesAsync();
        var quotes = new QuoteRepository(db);
        var clock = Substitute.For<IDateTimeProvider>();
        clock.UtcNow.Returns(DateTime.UtcNow);
        var handler = new ConfigureQuoteCommandHandler(quotes, new UnitOfWork(db), s.Capacity, clock,
            new DefaultCommercialPolicyProvider(), s.Orders);

        var pinned = await handler.Handle(new(s.Customer, s.Source.Id, 2, true, AutomaticQuantity: 3, PinnedQuantity: 2), default);
        pinned.IsSuccess.Should().BeTrue();
        pinned.Value.Items.Single().Quantity.Should().Be(2);
        pinned.Value.TotalPrice.Should().Be(s.Unit.TotalAmount * 2);
        pinned.Value.UnpinnedPriceVnd.Should().Be((long)(s.Automatic.TotalAmount * 3));
        var basis = pinned.Value.Items.Single().Calculation!.ConfigurationBasis!;
        basis.AutomaticQuantity.Should().Be(3);
        basis.PinnedQuantity.Should().Be(2);

        db.ChangeTracker.Clear();
        var automatic = await handler.Handle(new(s.Customer, s.Source.Id, 3, false, 3, 2), default);
        automatic.IsSuccess.Should().BeTrue();
        automatic.Value.TotalPrice.Should().Be(s.Automatic.TotalAmount * 3);
        automatic.Value.Items.Single().Quantity.Should().Be(3);
        automatic.Value.IsPinnedModelQuote.Should().BeFalse();
        var order = Order.CreateFromQuote((await quotes.GetByIdAsync(s.Source.Id))!, Address.Create("1 A", "B", "C", "HCM", ""), "TEST");
        order.Items.Single().Quantity.Should().Be(3);
        order.TotalPrice.Amount.Should().Be(s.Automatic.TotalAmount * 3);
        order.Items.Single().PinnedModelId.Should().BeNull();

        db.ChangeTracker.Clear();
        var restored = (await quotes.GetByIdAsync(s.Source.Id))!;
        var stored = JsonSerializer.Deserialize<QuotePriceBreakdown>(restored.Items.Single().CalculationJson!)!;
        stored.ConfigurationBasis!.PinnedQuantity.Should().Be(2);
        var selectedAgain = await handler.Handle(new(s.Customer, s.Source.Id, 2, true, 3, 2), default);
        selectedAgain.Value.TotalPrice.Should().Be(s.Unit.TotalAmount * 2);
        selectedAgain.Value.Items.Single().Quantity.Should().Be(2);
        (await db.Set<Quote>().CountAsync()).Should().Be(1);
        (await db.Set<QuoteItem>().CountAsync()).Should().Be(1);
    }

    [Theory]
    [InlineData(0, 2)]
    [InlineData(2, 101)]
    [InlineData(2, 3)]
    public async Task Invalid_or_inconsistent_option_quantities_cannot_change_the_draft(int automatic, int pinned)
    {
        var s = new Setup().Initialize();
        var result = await s.Handler.Handle(new(s.Customer, s.Source.Id, 2, true, automatic, pinned), default);
        result.IsFailure.Should().BeTrue();
        s.Source.Items.Single().Quantity.Should().Be(1);
        await s.UnitOfWork.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Machine_option_switch_is_persisted_independently_of_the_selected_print_option()
    {
        var s = new Setup().Initialize();
        var disabled = await s.Handler.Handle(new(s.Customer, s.Source.Id, 1, false, PinningEnabled: false), default);
        disabled.IsSuccess.Should().BeTrue();
        disabled.Value.IsPinnedModelQuote.Should().BeFalse();
        disabled.Value.Items.Single().Calculation!.ConfigurationBasis!.PinningEnabled.Should().BeFalse();
        disabled.Value.Items.Single().Calculation!.ConfigurationBasis!.Pinned.Should().NotBeNull();

        var enabled = await s.Handler.Handle(new(s.Customer, s.Source.Id, 1, false, PinningEnabled: true), default);
        enabled.IsSuccess.Should().BeTrue();
        enabled.Value.IsPinnedModelQuote.Should().BeFalse();
        enabled.Value.Items.Single().Calculation!.ConfigurationBasis!.PinningEnabled.Should().BeTrue();
        enabled.Value.Id.Should().Be(s.Source.Id);
    }

    [Fact]
    public async Task A_pinned_option_cannot_be_selected_when_machine_pinning_is_explicitly_disabled()
    {
        var s = new Setup().Initialize();
        var result = await s.Handler.Handle(new(s.Customer, s.Source.Id, 1, true, PinningEnabled: false), default);
        result.IsFailure.Should().BeTrue();
        await s.UnitOfWork.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }
}
