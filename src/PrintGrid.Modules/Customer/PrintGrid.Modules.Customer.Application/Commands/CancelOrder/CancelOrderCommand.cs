using MediatR;
using PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;
using PrintGrid.Modules.Customer.Application.DTOs;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.Results;

namespace PrintGrid.Modules.Customer.Application.Commands.CancelOrder;

/// <summary>
/// B17a — the customer cancels their own order before a lab starts printing it. Whatever they paid is
/// (normally the deposit) is queued for a refund of exactly that amount, the order's unstarted jobs are stopped and the labs' reserved material
/// is released. Everything is saved in one transaction: a refusal at any step changes nothing.
/// </summary>
public sealed record CancelOrderCommand(Guid CustomerId, Guid OrderId, string? Reason) : IRequest<Result<OrderDto>>;

public sealed class CancelOrderCommandHandler(
    IOrderRepository orders,
    IQuoteRepository quotes,
    IRefundRequestRepository refunds,
    IOrderProductionCanceller production,
    IUnitOfWork unitOfWork,
    IDateTimeProvider clock) : IRequestHandler<CancelOrderCommand, Result<OrderDto>>
{
    public async Task<Result<OrderDto>> Handle(CancelOrderCommand command, CancellationToken cancellationToken)
    {
        var order = await orders.GetByIdAsync(command.OrderId, cancellationToken);
        if (order is null)
            return Result.Failure<OrderDto>(Error.NotFound("Order", command.OrderId));

        var allowed = order.EnsureCustomerCanCancel(command.CustomerId);
        if (allowed.IsFailure) return Result.Failure<OrderDto>(allowed.Error);

        // Jobs exist only once the deposit confirmed the order.
        IReadOnlyList<Guid> affectedLabs = [];
        if (order.Status == OrderStatus.Confirmed)
        {
            var stopped = await production.CancelUnstartedAsync(
                order.Items.Select(i => i.Id).ToList(),
                $"Khách hủy đơn {order.OrderNumber} trước khi sản xuất.",
                cancellationToken);
            if (stopped.IsFailure) return Result.Failure<OrderDto>(stopped.Error);
            affectedLabs = stopped.Value;
        }

        var previousStatus = order.Status;
        var cancelled = order.CancelByCustomer(command.CustomerId, command.Reason, clock.UtcNow, affectedLabs);
        if (cancelled.IsFailure) return Result.Failure<OrderDto>(cancelled.Error);

        // A cancelled order must not linger in the Ops quote review queue.
        if (previousStatus == OrderStatus.AwaitingApproval
            && await quotes.GetByIdAsync(order.QuoteId, cancellationToken) is { Status: QuoteStatus.PendingReview } quote)
        {
            var withdrawn = quote.WithdrawFromReview();
            if (withdrawn.IsFailure) return Result.Failure<OrderDto>(withdrawn.Error);
        }

        var pendingRefund = 0m;
        if (order.CancellationRefundAmount > 0m)
        {
            var refund = RefundRequest.QueueForCancellation(order, clock.UtcNow);
            await refunds.AddAsync(refund, cancellationToken);
            pendingRefund = refund.Amount;
        }

        await unitOfWork.SaveChangesAsync(cancellationToken);
        return Result.Success(GetOrdersQueryHandler.Map(order, pendingRefund));
    }
}
