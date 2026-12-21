using Microsoft.EntityFrameworkCore;
using NSubstitute;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Customer.Application.Commands.CancelOrder;
using PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;
using PrintGrid.Modules.Customer.Application.Commands.Refunds;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.Modules.Customer.Domain.Events;
using PrintGrid.Modules.Customer.Domain.ValueObjects;
using PrintGrid.Modules.Customer.Infrastructure.Persistence.Repositories;
using PrintGrid.Modules.Scheduling.Domain.Entities;
using PrintGrid.Modules.Scheduling.Domain.Enums;
using PrintGrid.Modules.Scheduling.Domain.ValueObjects;
using PrintGrid.Modules.Scheduling.Infrastructure.Persistence.Repositories;
using PrintGrid.Modules.Scheduling.Infrastructure.Scheduling;
using PrintGrid.SharedKernel.Common;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.OrderWorkflowTests;

/// <summary>B17a: the customer cancels before printing starts and gets back 100% of what they paid.</summary>
public sealed class CustomerCancellationTests
{
    private static readonly DateTime Now = new(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task An_unpaid_order_is_cancelled_with_its_reason_and_no_refund()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order();

        var result = await fixture.Cancel(order, " Đặt nhầm ");

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        result.Value.Status.Should().Be("Cancelled");
        result.Value.CancellationReason.Should().Be("Đặt nhầm");
        result.Value.CancelledAtUtc.Should().Be(Now);
        result.Value.PendingRefundAmount.Should().Be(0);
        result.Value.CanCancel.Should().BeFalse();
        (await fixture.Db.Set<RefundRequest>().CountAsync()).Should().Be(0);
        fixture.Published.OfType<OrderCancelledEvent>().Should().ContainSingle()
            .Which.Should().Match<OrderCancelledEvent>(e => e.RefundAmount == 0 && e.PreviousStatus == "PaymentPending");
    }

    [Fact]
    public async Task A_confirmed_order_stops_its_unstarted_jobs_and_queues_a_deposit_refund()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(paidDeposit: true);
        var labId = Guid.NewGuid();
        var pending = await fixture.Job(order, JobStatus.Pending);
        var accepted = await fixture.Job(order, JobStatus.Accepted, labId);

        var result = await fixture.Cancel(order, null);

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        result.Value.PendingRefundAmount.Should().Be(order.PaidAmount);
        // Only the 30% deposit was paid: that is what comes back, never the order total.
        order.PaidAmount.Should().Be(order.DepositAmount).And.BeLessThan(order.TotalPrice.Amount);
        result.Value.PendingRefundAmount.Should().Be(60_000m);
        await using var fresh = fixture.Fresh();
        (await fresh.Set<Job>().Where(j => j.Id == pending.Id || j.Id == accepted.Id).Select(j => j.Status).ToListAsync())
            .Should().OnlyContain(status => status == JobStatus.Cancelled);
        var refund = await fresh.Set<RefundRequest>().SingleAsync();
        refund.Should().Match<RefundRequest>(r => r.OrderId == order.Id && r.Amount == order.PaidAmount
            && r.Source == RefundRequest.CancellationSource && r.Status == "Pending"
            && r.OrderItemId == null && r.DateChangeRequestId == null);
        fixture.Published.OfType<OrderCancelledEvent>().Single().AffectedLabIds.Should().Equal(labId);
    }

    [Fact]
    public async Task An_order_recorded_as_fully_paid_still_refunds_only_the_deposit_on_cancellation()
    {
        // Legacy demo orders recorded the whole total as paid at placement; cancelling before
        // production must still give back the deposit only, never the order total.
        await using var fixture = new Fixture();
        var order = await fixture.Order(paidInFull: true);
        order.PaidAmount.Should().Be(order.TotalPrice.Amount);

        var result = await fixture.Cancel(order, null);

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        result.Value.PendingRefundAmount.Should().Be(order.DepositAmount).And.Be(60_000m);
        await using var fresh = fixture.Fresh();
        (await fresh.Set<RefundRequest>().SingleAsync()).Amount.Should().Be(60_000m);
        fixture.Published.OfType<OrderCancelledEvent>().Single().RefundAmount.Should().Be(60_000m);
    }

    [Fact]
    public async Task Once_a_lab_started_printing_nothing_is_cancelled()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(paidDeposit: true);
        var waiting = await fixture.Job(order, JobStatus.Accepted, Guid.NewGuid());
        await fixture.Job(order, JobStatus.InProgress, Guid.NewGuid());

        var result = await fixture.Cancel(order, null);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("conflict");
        await using var fresh = fixture.Fresh();
        (await fresh.Set<Order>().SingleAsync()).Status.Should().Be(OrderStatus.Confirmed);
        (await fresh.Set<Job>().SingleAsync(j => j.Id == waiting.Id)).Status.Should().Be(JobStatus.Accepted);
        (await fresh.Set<RefundRequest>().CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task An_order_in_production_cannot_be_cancelled_by_the_customer()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(paidDeposit: true);
        order.TransitionTo(OrderStatus.InProduction);
        await fixture.Db.SaveChangesAsync();

        var result = await fixture.Cancel(order, null);

        result.IsFailure.Should().BeTrue();
        result.Error.Message.Should().Contain("liên hệ PrintGrid");
    }

    [Fact]
    public async Task Another_customer_cannot_cancel_the_order_and_a_cancelled_order_stays_cancelled_once()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(paidDeposit: true);

        var stranger = await fixture.Handler.Handle(new CancelOrderCommand(Guid.NewGuid(), order.Id, null), default);
        stranger.Error.Code.Should().Be("not_found");

        (await fixture.Cancel(order, null)).IsSuccess.Should().BeTrue();
        var again = await fixture.Cancel(order, null);
        again.Error.Code.Should().Be("conflict");
        (await fixture.Db.Set<RefundRequest>().CountAsync()).Should().Be(1, "a retry never queues a second refund");
    }

    [Fact]
    public async Task Cancelling_while_ops_reviews_the_quote_takes_it_out_of_the_review_queue()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(awaitingReview: true);

        var result = await fixture.Cancel(order, null);

        result.IsSuccess.Should().BeTrue(result.Error.Message);
        (await new QuoteRepository(fixture.Db).GetDraftsAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task The_timeline_of_an_order_awaiting_approval_shows_only_the_review_stage_as_current()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(awaitingReview: true);
        order.Status.Should().Be(OrderStatus.AwaitingApproval);

        var timeline = await Timeline(order);

        timeline.CurrentStage.Should().Be("Awaiting Approval");
        timeline.Stages.Should().ContainSingle(s => s.IsCurrent).Which.StageName.Should().Be("Awaiting Approval");
        timeline.Stages.Should().OnlyContain(s => s.CompletedAt == null);
    }

    [Fact]
    public async Task The_timeline_of_a_cancelled_order_has_no_current_stage()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(awaitingReview: true);
        (await fixture.Cancel(order, null)).IsSuccess.Should().BeTrue();

        var timeline = await Timeline(order);

        timeline.CurrentStage.Should().Be("Cancelled");
        timeline.Stages.Should().NotContain(s => s.IsCurrent);
    }

    private static async Task<PrintGrid.Modules.Customer.Application.DTOs.CustomerTimelineDto> Timeline(Order order)
    {
        var repository = Substitute.For<PrintGrid.Modules.Customer.Domain.Repositories.IOrderRepository>();
        repository.GetByIdAsync(order.Id, Arg.Any<CancellationToken>()).Returns(order);
        var result = await new GetOrderTimelineQueryHandler(repository)
            .Handle(new GetOrderTimelineQuery(order.Id, order.CustomerId), default);
        result.IsSuccess.Should().BeTrue();
        return result.Value;
    }

    [Fact]
    public async Task Ops_paying_the_refund_shows_it_as_refunded_and_tells_the_customer()
    {
        await using var fixture = new Fixture();
        var order = await fixture.Order(paidDeposit: true);
        await fixture.Cancel(order, null);
        var refund = await fixture.Db.Set<RefundRequest>().SingleAsync();

        var processed = await new ProcessRefundCommandHandler(new RefundRequestRepository(fixture.Db),
                new OrderRepository(fixture.Db), new UnitOfWork(fixture.Db))
            .Handle(new ProcessRefundCommand(refund.Id, true, null, Guid.NewGuid()), default);

        processed.IsSuccess.Should().BeTrue(processed.Error.Message);
        var listed = await new GetOrdersQueryHandler(new OrderRepository(fixture.Db), new RefundRequestRepository(fixture.Db))
            .Handle(new GetOrdersQuery(fixture.Customer), default);
        listed.Value.Single().Should().Match<PrintGrid.Modules.Customer.Application.DTOs.OrderDto>(o =>
            o.PendingRefundAmount == 0 && o.RefundedAmount == order.PaidAmount);
        fixture.Published.OfType<OrderRefundedEvent>().Should().ContainSingle().Which.Amount.Should().Be(order.PaidAmount);
    }

    private sealed class Fixture : IAsyncDisposable
    {
        private readonly DbContextOptions<PrintGridDbContext> _options;
        private readonly MediatR.IPublisher _publisher = Substitute.For<MediatR.IPublisher>();

        public Fixture()
        {
            ModuleAssemblyRegistry.Register(typeof(PrintGrid.Modules.Customer.Infrastructure.CustomerModule).Assembly);
            ModuleAssemblyRegistry.Register(typeof(PrintGrid.Modules.Scheduling.Infrastructure.SchedulingModule).Assembly);
            _options = new DbContextOptionsBuilder<PrintGridDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
            // PrintGridDbContext publishes each event as IDomainEvent (the generic overload).
            _publisher.Publish(Arg.Do<IDomainEvent>(e => Published.Add(e)), Arg.Any<CancellationToken>()).Returns(Task.CompletedTask);
            Db = new PrintGridDbContext(_options, _publisher);
            var clock = Substitute.For<IDateTimeProvider>();
            clock.UtcNow.Returns(Now);
            Handler = new CancelOrderCommandHandler(new OrderRepository(Db), new QuoteRepository(Db),
                new RefundRequestRepository(Db), new OrderProductionCanceller(Db, new LabRepository(Db)),
                new UnitOfWork(Db), clock);
        }

        public PrintGridDbContext Db { get; }
        public Guid Customer { get; } = Guid.NewGuid();
        public CancelOrderCommandHandler Handler { get; }
        public List<object> Published { get; } = [];

        public PrintGridDbContext Fresh() => new(_options);

        public Task<PrintGrid.SharedKernel.Results.Result<PrintGrid.Modules.Customer.Application.DTOs.OrderDto>> Cancel(Order order, string? reason) =>
            Handler.Handle(new CancelOrderCommand(Customer, order.Id, reason), default);

        public async Task<Order> Order(bool paidDeposit = false, bool awaitingReview = false, bool paidInFull = false)
        {
            var quote = Quote.CreatePending(Customer, TimeSpan.FromHours(48));
            quote.AddItem(Guid.NewGuid(), 2, PrintConfiguration.Create("PLA", "BLACK", .2m, 20, .3m),
                Money.Of(100_000m), 30, 10, 50_000, 50_000, 20, 20, 20);
            quote.MarkDraft(new DateOnly(2026, 12, 10), "test");
            if (awaitingReview) quote.SubmitForReview();
            else quote.Approve(null, quote.TotalPrice.Amount, quote.PromisedDeliveryDate, null, Now, TimeSpan.FromHours(48), true, 0);

            var order = PrintGrid.Modules.Customer.Domain.Entities.Order.CreateFromQuote(
                quote, Address.Create("1 Le Loi", "Ben Nghe", "Q1", "HCM", "700000"), $"PG-{Guid.NewGuid():N}"[..20], depositPercent: 30);
            if (paidDeposit) order.ApplyPayment(order.DepositAmount, "SEPAY-1").IsSuccess.Should().BeTrue();
            if (paidInFull) order.ApplyPayment(order.TotalPrice.Amount, "AUTO-1").IsSuccess.Should().BeTrue();
            Db.AddRange(quote, order);
            await Db.SaveChangesAsync();
            Published.Clear();
            return order;
        }

        public async Task<Job> Job(Order order, JobStatus status, Guid? labId = null)
        {
            var job = PrintGrid.Modules.Scheduling.Domain.Entities.Job.Create(order.Items.Single().Id, Guid.NewGuid(),
                JobSpecification.Create(BuildVolume.Create(20, 20, 20), "PLA", "BLACK", .2m, .3m, PrintTechnology.Fdm, 10m),
                30, new DateOnly(2026, 12, 8));
            if (labId is { } lab) job.AssignTo(lab, Guid.NewGuid(), Now, Now.AddHours(1), 1m);
            Db.Add(job);
            Db.Entry(job).Property(x => x.Status).CurrentValue = status;
            await Db.SaveChangesAsync();
            Published.Clear();
            return job;
        }

        public ValueTask DisposeAsync() => Db.DisposeAsync();
    }
}
