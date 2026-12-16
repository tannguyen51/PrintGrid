using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using PrintGrid.Api.EventHandlers;
using PrintGrid.Api.Hubs;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Events;
using PrintGrid.Modules.Customer.Domain.ValueObjects;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.OrderWorkflowTests;

/// <summary>The bell must hear about uploads, moderation, placement, quote approval and the deposit.</summary>
public sealed class CustomerActivityNotificationTests
{
    [Fact]
    public void A_customer_upload_enters_the_review_queue_but_a_platform_sample_does_not()
    {
        var upload = Model.Create(Guid.NewGuid(), "Bracket", null, "bracket.stl", "STL", 100, null, "models/b.stl", "hash");
        upload.DomainEvents.OfType<ModelReviewRequestedEvent>().Should().ContainSingle()
            .Which.Should().Match<ModelReviewRequestedEvent>(e => e.ModelId == upload.Id && !e.IsResubmission);

        var sample = Model.Create(Guid.NewGuid(), "Sample", null, "s.stl", "STL", 100, null, "models/s.stl", "hash",
            emitUploadReceipt: false);
        sample.Approve(null, DateTime.UtcNow, "Platform sample");
        sample.DomainEvents.Should().BeEmpty();
    }

    [Fact]
    public void Moderation_decisions_and_resubmissions_raise_events_for_the_owner()
    {
        var model = Model.Create(Guid.NewGuid(), "Bracket", "matte", "bracket.stl", "STL", 100, null, "models/b.stl", "hash");
        model.ClearDomainEvents();

        model.Reject(Guid.NewGuid(), DateTime.UtcNow, "File lỗi");
        model.DomainEvents.OfType<ModelReviewedEvent>().Should().ContainSingle()
            .Which.Should().Match<ModelReviewedEvent>(e => !e.Approved && e.Reason == "File lỗi" && e.CustomerId == model.CustomerId);

        model.ClearDomainEvents();
        model.UpdateDetails("Bracket", "glossy", "bracket.stl", "STL", 100, null);
        model.DomainEvents.OfType<ModelReviewRequestedEvent>().Should().ContainSingle().Which.IsResubmission.Should().BeTrue();

        model.ClearDomainEvents();
        model.UpdateDetails("Bracket", "glossy, red", "bracket.stl", "STL", 100, null);
        model.DomainEvents.Should().BeEmpty("a model still waiting in the queue is not announced twice");

        model.Approve(Guid.NewGuid(), DateTime.UtcNow);
        model.DomainEvents.OfType<ModelReviewedEvent>().Should().ContainSingle().Which.Approved.Should().BeTrue();
    }

    [Fact]
    public void Placing_an_order_and_approving_a_submitted_quote_raise_events()
    {
        var quote = NewQuote();
        var order = Order.CreateFromQuote(quote, Address(), "PG-1", depositPercent: 30);
        order.DomainEvents.OfType<OrderPlacedEvent>().Should().ContainSingle()
            .Which.Should().Match<OrderPlacedEvent>(e => e.AwaitingApproval && e.CustomerId == quote.CustomerId && e.LineCount == 1);

        quote.SubmitForReview();
        quote.Approve(Guid.NewGuid(), 1000, quote.PromisedDeliveryDate, null, DateTime.UtcNow, TimeSpan.FromHours(48), false, 10);
        quote.DomainEvents.OfType<QuoteApprovedEvent>().Should().ContainSingle().Which.WasSubmitted.Should().BeTrue();

        var auto = NewQuote();
        auto.Approve(null, 1000, auto.PromisedDeliveryDate, null, DateTime.UtcNow, TimeSpan.FromHours(48), true, 10);
        auto.DomainEvents.OfType<QuoteApprovedEvent>().Single().WasSubmitted.Should().BeFalse();
    }

    [Fact]
    public async Task An_order_awaiting_review_notifies_the_customer_and_every_ops_manager()
    {
        await using var fixture = new Fixture();
        var customer = await fixture.User("Customer");
        var ops = await fixture.User("OpsManager");
        await fixture.User("LabOperator");
        var orderId = Guid.NewGuid();

        await fixture.Handler.Handle(new OrderPlacedEvent(orderId, customer, "PG-7", true, 2, 0), default);

        var stored = await fixture.Db.UserNotifications.AsNoTracking().ToListAsync();
        stored.Should().HaveCount(2);
        stored.Single(n => n.UserId == customer).Should().Match<PrintGrid.Infrastructure.Shared.Persistence.Notifications.UserNotification>(n =>
            n.Link == $"/orders/{orderId}" && n.Message.Contains("PG-7") && n.Message.Contains("2 sản phẩm"));
        stored.Single(n => n.UserId == ops).Link.Should().Be("/quote-reviews");
        fixture.Clients.Received(1).Group(NotificationHub.UserGroup(customer));
        fixture.Clients.Received(1).Group(NotificationHub.UserGroup(ops));
    }

    [Fact]
    public async Task An_upload_notifies_ops_and_confirms_receipt_to_the_customer()
    {
        await using var fixture = new Fixture();
        var customer = await fixture.User("Customer");
        var ops = await fixture.User("OpsManager");
        var modelId = Guid.NewGuid();

        await fixture.Handler.Handle(new ModelReviewRequestedEvent(modelId, customer, "Bracket", false), default);
        await fixture.Handler.Handle(new ModelReviewedEvent(modelId, customer, "Bracket", true, null), default);

        var stored = await fixture.Db.UserNotifications.AsNoTracking().OrderBy(n => n.CreatedAtUtc).ToListAsync();
        stored.Where(n => n.UserId == ops).Should().ContainSingle().Which.Link.Should().Be("/model-reviews");
        stored.Where(n => n.UserId == customer).Select(n => n.Link)
            .Should().BeEquivalentTo(["/models", $"/models/{modelId}/order"]);
    }

    [Fact]
    public async Task An_engine_approval_is_silent_but_an_ops_approval_points_the_customer_at_the_order()
    {
        await using var fixture = new Fixture();
        var customer = await fixture.User("Customer");
        var quote = NewQuote(customer);
        var order = Order.CreateFromQuote(quote, Address(), "PG-9", depositPercent: 50);
        fixture.Db.Add(quote);
        fixture.Db.Add(order);
        await fixture.Db.SaveChangesAsync();

        await fixture.Handler.Handle(new QuoteApprovedEvent(quote.Id, customer, WasSubmitted: false), default);
        (await fixture.Db.UserNotifications.CountAsync()).Should().Be(0);

        await fixture.Handler.Handle(new QuoteApprovedEvent(quote.Id, customer, WasSubmitted: true), default);
        var notification = await fixture.Db.UserNotifications.SingleAsync();
        notification.Link.Should().Be($"/orders/{order.Id}");
        notification.Message.Should().Contain("PG-9").And.Contain("500");
    }

    [Fact]
    public async Task A_cancellation_with_a_refund_reaches_the_customer_ops_and_the_lab_team()
    {
        await using var fixture = new Fixture();
        var customer = await fixture.User("Customer");
        var ops = await fixture.User("OpsManager");
        var owner = Guid.NewGuid();
        var operatorId = Guid.NewGuid();
        var lab = PrintGrid.Modules.Scheduling.Domain.Entities.Lab.Onboard("Lab A", "HCM", 1, ownerUserId: owner);
        lab.AddStaff(operatorId);
        fixture.Db.Add(lab);
        await fixture.Db.SaveChangesAsync();
        var orderId = Guid.NewGuid();

        await fixture.Handler.Handle(new OrderCancelledEvent(orderId, customer, "PG-5", "Confirmed", 60_000m,
            "Đặt nhầm", [lab.Id]), default);

        var stored = await fixture.Db.UserNotifications.AsNoTracking().ToListAsync();
        stored.Single(n => n.UserId == customer).Message.Should().Contain("60.000 đ").And.Contain("đúng số tiền bạn đã thanh toán");
        stored.Single(n => n.UserId == ops).Should().Match<PrintGrid.Infrastructure.Shared.Persistence.Notifications.UserNotification>(n =>
            n.Link == "/ops/refunds" && n.Message.Contains("Đặt nhầm"));
        stored.Where(n => n.Link == "/lab/queue").Select(n => n.UserId).Should().BeEquivalentTo([owner, operatorId]);
    }

    private static Quote NewQuote(Guid? customerId = null)
    {
        var quote = Quote.CreatePending(customerId ?? Guid.NewGuid(), TimeSpan.FromHours(24));
        quote.AddItem(Guid.NewGuid(), 1, PrintConfiguration.Create("PLA", "BLACK", 0.2m, 20, 0.3m), Money.Of(1000m),
            estimatedPrintMinutes: 60, estimatedMaterialGrams: 10m, materialCostAmount: 600m, machineTimeCostAmount: 400m,
            boundingWidthMm: 20m, boundingDepthMm: 20m, boundingHeightMm: 20m);
        quote.MarkDraft(DateOnly.FromDateTime(DateTime.UtcNow).AddDays(5), "v1");
        return quote;
    }

    private static Address Address() => PrintGrid.SharedKernel.ValueObjects.Address.Create("1 Le Loi", "Ben Nghe", "Q1", "HCM", "700000");

    private sealed class Fixture : IAsyncDisposable
    {
        public PrintGridDbContext Db { get; }
        public IHubClients Clients { get; } = Substitute.For<IHubClients>();
        public CustomerActivityNotificationHandler Handler { get; }

        public Fixture()
        {
            ModuleAssemblyRegistry.Register(typeof(PrintGrid.Modules.Customer.Infrastructure.CustomerModule).Assembly);
            ModuleAssemblyRegistry.Register(typeof(PrintGrid.Modules.Scheduling.Infrastructure.SchedulingModule).Assembly);
            Db = new PrintGridDbContext(new DbContextOptionsBuilder<PrintGridDbContext>()
                .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
            var hub = Substitute.For<IHubContext<NotificationHub>>();
            hub.Clients.Returns(Clients);
            Handler = new CustomerActivityNotificationHandler(Db,
                new UserNotificationSender(Db, hub, NullLogger<UserNotificationSender>.Instance));
        }

        public async Task<Guid> User(string role)
        {
            var user = PrintGrid.Modules.Customer.Domain.Entities.Customer.Register(
                $"{Guid.NewGuid():N}@example.test", "hash", role, null);
            user.AssignRole(role);
            Db.Add(user);
            await Db.SaveChangesAsync();
            return user.Id;
        }

        public ValueTask DisposeAsync() => Db.DisposeAsync();
    }
}
