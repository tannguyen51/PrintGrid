using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using NSubstitute;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.Modules.Customer.Domain.ValueObjects;
using PrintGrid.Modules.Customer.Infrastructure.Persistence.Repositories;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.OrderWorkflowTests;

/// <summary>Cart checkout: several model quotes become one order with one payment and one delivery.</summary>
public sealed class CartCheckoutTests
{
    private static readonly DateTime Now = new(2026, 11, 19, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Approved_quotes_become_one_payable_order_with_every_line_and_the_sources_are_consumed()
    {
        await using var fixture = new Fixture();
        var first = fixture.Ready(price: 1000, quantity: 2);
        var second = fixture.Ready(price: 3000, quantity: 1);
        await fixture.Seed(first, second);

        var result = await fixture.Place.Handle(fixture.Command(first, second), default);

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        result.Value.Status.Should().Be("PaymentPending");
        result.Value.TotalAmount.Should().Be(5000);
        result.Value.Items.Should().HaveCount(2);
        result.Value.Items.Select(i => i.ModelId).Should().BeEquivalentTo(new[] { first.Items.Single().ModelId, second.Items.Single().ModelId });
        first.Status.Should().Be(QuoteStatus.Converted);
        second.Status.Should().Be(QuoteStatus.Converted);
        var order = await fixture.Db.Set<Order>().Include(o => o.Items).SingleAsync();
        var combined = await fixture.Quotes.GetByIdAsync(order.QuoteId);
        combined!.Status.Should().Be(QuoteStatus.Converted);
        combined.Items.Should().HaveCount(2);
        (await fixture.Db.Set<Quote>().CountAsync()).Should().Be(3);

        var again = await fixture.Place.Handle(fixture.Command(first, second), default);
        again.IsFailure.Should().BeTrue();
        (await fixture.Db.Set<Order>().CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task A_cart_with_a_draft_is_submitted_to_ops_as_one_combined_quote()
    {
        await using var fixture = new Fixture();
        var draft = fixture.Draft(price: 1000);
        var ready = fixture.Ready(price: 2000);
        await fixture.Seed(draft, ready);

        var result = await fixture.Place.Handle(fixture.Command(draft, ready), default);

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        result.Value.Status.Should().Be("AwaitingApproval");
        var queue = await fixture.Quotes.GetDraftsAsync();
        queue.Should().ContainSingle().Which.Items.Should().HaveCount(2);
        draft.Status.Should().Be(QuoteStatus.Converted);
        ready.Status.Should().Be(QuoteStatus.Converted);
    }

    [Fact]
    public async Task Previewing_the_cart_delivery_never_creates_a_quote()
    {
        await using var fixture = new Fixture();
        var first = fixture.Ready(); var second = fixture.Draft();
        await fixture.Seed(first, second);

        var preview = await fixture.Preview.Handle(new PreviewCartDeliveryQuery(fixture.Owner, [first.Id, second.Id],
            DateOnly.FromDateTime(Now).AddDays(9)), default);

        preview.IsSuccess.Should().BeTrue(preview.Error.Message);
        preview.Value.CanMeetRequestedDate.Should().BeTrue();
        await fixture.Db.SaveChangesAsync();
        (await fixture.Db.Set<Quote>().CountAsync()).Should().Be(2);
        first.Status.Should().Be(QuoteStatus.Ready);
        second.Status.Should().Be(QuoteStatus.Draft);
    }

    [Fact]
    public async Task A_failed_checkout_leaves_the_cart_quotes_untouched()
    {
        await using var fixture = new Fixture();
        var first = fixture.Ready(); var second = fixture.Ready();
        await fixture.Seed(first, second);

        // Earlier than the earliest feasible delivery date.
        var result = await fixture.Place.Handle(fixture.Command(first, second) with
            { RequestedDeliveryDate = DateOnly.FromDateTime(Now).AddDays(1) }, default);

        result.IsFailure.Should().BeTrue();
        await using var fresh = new PrintGridDbContext(fixture.Options);
        (await fresh.Set<Quote>().CountAsync()).Should().Be(2);
        (await fresh.Set<Quote>().Select(q => q.Status).ToListAsync()).Should().OnlyContain(s => s == QuoteStatus.Ready);
        (await fresh.Set<Order>().CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Another_customers_or_expired_quotes_cannot_be_checked_out()
    {
        await using var fixture = new Fixture();
        var mine = fixture.Ready();
        var theirs = fixture.Ready(owner: Guid.NewGuid());
        var expired = fixture.Ready(validity: TimeSpan.FromMinutes(-1));
        await fixture.Seed(mine, theirs, expired);

        (await fixture.Place.Handle(fixture.Command(mine, theirs), default)).Error.Code.Should().Be("not_found");
        (await fixture.Place.Handle(fixture.Command(mine, expired), default)).Error.Code.Should().Be("conflict");
        (await fixture.Db.Set<Order>().CountAsync()).Should().Be(0);
        mine.Status.Should().Be(QuoteStatus.Ready);
    }

    [Fact]
    public async Task A_single_quote_cart_is_ordered_as_it_is()
    {
        await using var fixture = new Fixture();
        var only = fixture.Ready(price: 1500);
        await fixture.Seed(only);

        var result = await fixture.Place.Handle(fixture.Command(only), default);

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        (await fixture.Orders.GetByQuoteIdAsync(only.Id)).Should().NotBeNull();
        (await fixture.Db.Set<Quote>().CountAsync()).Should().Be(1);
    }

    [Fact]
    public void Combining_keeps_approved_prices_and_the_earliest_expiry()
    {
        var owner = Guid.NewGuid();
        var adjusted = NewQuote(owner, 1000, 1);
        adjusted.Approve(Guid.NewGuid(), 1050, adjusted.PromisedDeliveryDate, "Phụ phí xử lý", Now, TimeSpan.FromHours(10), false, 10);
        var automatic = NewQuote(owner, 2000, 1);
        automatic.Approve(null, 2000, automatic.PromisedDeliveryDate.AddDays(2), "Lịch máy", Now, TimeSpan.FromHours(48), true, 0);

        var combined = Quote.Combine(owner, [adjusted, automatic], Now.AddHours(1));

        combined.IsSuccess.Should().BeTrue(combined.Error.Message);
        combined.Value.Status.Should().Be(QuoteStatus.Ready);
        combined.Value.TotalPrice.Amount.Should().Be(3050);
        combined.Value.ExpiresAt.Should().Be(Now.AddHours(10));
        combined.Value.PromisedDeliveryDate.Should().Be(automatic.PromisedDeliveryDate);
        combined.Value.AutoApproved.Should().BeFalse();
        combined.Value.Items.Should().OnlyContain(i => i.QuoteId == combined.Value.Id);
        adjusted.Status.Should().Be(QuoteStatus.Ready);
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public DbContextOptions<PrintGridDbContext> Options { get; }
        public PrintGridDbContext Db { get; }
        public Guid Owner { get; } = Guid.NewGuid();
        public QuoteRepository Quotes { get; }
        public OrderRepository Orders { get; }
        public PlaceCartOrderCommandHandler Place { get; }
        public PreviewCartDeliveryQueryHandler Preview { get; }

        public Fixture()
        {
            ModuleAssemblyRegistry.Register(typeof(PrintGrid.Modules.Customer.Infrastructure.CustomerModule).Assembly);
            ModuleAssemblyRegistry.Register(typeof(PrintGrid.Modules.Scheduling.Infrastructure.SchedulingModule).Assembly);
            Options = new DbContextOptionsBuilder<PrintGridDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
            Db = new PrintGridDbContext(Options);
            Quotes = new QuoteRepository(Db); Orders = new OrderRepository(Db);
            var models = Substitute.For<IModelRepository>();
            models.GetByIdAsync(Arg.Any<Guid>(), Arg.Any<CancellationToken>()).Returns(_ =>
            {
                var model = Model.Create(Owner, "Part", null, "part.stl", "STL", 100, null, "models/part.stl", "hash");
                model.Approve(null, Now);
                return model;
            });
            var capacity = Substitute.For<IProductionCapacityProbe>();
            capacity.FindEarliestFeasibleDeliveryAsync(Arg.Any<IReadOnlyList<TrialPlacementLine>>(), Arg.Any<DateTime>(), Arg.Any<CancellationToken>())
                .Returns(new TrialPlacementResult(DateOnly.FromDateTime(Now).AddDays(5), "test"));
            var configuration = new ConfigurationBuilder().AddInMemoryCollection().Build();
            var delivery = new OrderDeliveryService(capacity, Clock(), configuration);
            Place = new PlaceCartOrderCommandHandler(Quotes, Orders, models, new UnitOfWork(Db), Clock(), configuration, delivery);
            Preview = new PreviewCartDeliveryQueryHandler(Quotes, Orders, Clock(), delivery);
        }

        public Quote Draft(decimal price = 1000, int quantity = 1) => NewQuote(Owner, price, quantity);

        public Quote Ready(decimal price = 1000, int quantity = 1, Guid? owner = null, TimeSpan? validity = null)
        {
            var quote = NewQuote(owner ?? Owner, price, quantity);
            quote.Approve(null, price * quantity, quote.PromisedDeliveryDate, null, Now, validity ?? TimeSpan.FromHours(48), true, 0);
            return quote;
        }

        public PlaceCartOrderCommand Command(params Quote[] quotes) => new(Owner, quotes.Select(q => q.Id).ToList(),
            "456 Quang Trung", "2", "Go Vap", "HCM", "700000", true, DateOnly.FromDateTime(Now).AddDays(9));

        public async Task Seed(params Quote[] quotes) { Db.AddRange(quotes); await Db.SaveChangesAsync(); }

        public ValueTask DisposeAsync() => Db.DisposeAsync();
    }

    private static Quote NewQuote(Guid owner, decimal price, int quantity)
    {
        var quote = Quote.CreatePending(owner, TimeSpan.FromHours(48));
        quote.AddItem(Guid.NewGuid(), quantity, PrintConfiguration.Create("PLA", "BLACK", .2m, 20, .3m), Money.Of(price), 30, 10, 500, 500, 20, 20, 20);
        quote.MarkDraft(DateOnly.FromDateTime(Now).AddDays(5), "test");
        return quote;
    }

    private static IDateTimeProvider Clock()
    {
        var clock = Substitute.For<IDateTimeProvider>(); clock.UtcNow.Returns(Now); clock.Today.Returns(DateOnly.FromDateTime(Now)); return clock;
    }
}
