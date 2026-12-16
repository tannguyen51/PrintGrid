using PrintGrid.SharedKernel.Common;
using PrintGrid.SharedKernel.Results;

namespace PrintGrid.Modules.Customer.Domain.Entities;

/// <summary>
/// A durable refund queue row (UC-028). Gateway execution is deliberately a later ops step.
/// Raised either by a rejected date change (one order line) or by the customer cancelling the
/// whole order before production (B17a).
/// </summary>
public sealed class RefundRequest : Entity<Guid>
{
    public const string DateChangeSource = "DateChange";
    public const string CancellationSource = "Cancellation";

    private RefundRequest() { }

    public Guid OrderId { get; private set; }
    /// <summary>The refunded line; null when the whole order is refunded.</summary>
    public Guid? OrderItemId { get; private set; }
    /// <summary>The rejected date change behind the refund; null for a cancellation.</summary>
    public Guid? DateChangeRequestId { get; private set; }
    /// <summary><see cref="DateChangeSource"/> or <see cref="CancellationSource"/>.</summary>
    public string Source { get; private set; } = DateChangeSource;
    public decimal Amount { get; private set; }
    public string Currency { get; private set; } = string.Empty;
    public string PaymentTransactionId { get; private set; } = string.Empty;
    public string Reason { get; private set; } = string.Empty;
    public string Status { get; private set; } = "Pending";
    public DateTime CreatedAtUtc { get; private set; }

    public static RefundRequest Queue(
        Guid orderId, Guid orderItemId, Guid dateChangeRequestId,
        decimal amount, string currency, string paymentTransactionId,
        string reason, DateTime createdAtUtc) => new()
    {
        Id = Guid.NewGuid(),
        OrderId = orderId,
        OrderItemId = orderItemId,
        DateChangeRequestId = dateChangeRequestId,
        Source = DateChangeSource,
        Amount = amount,
        Currency = currency,
        PaymentTransactionId = paymentTransactionId,
        Reason = reason,
        CreatedAtUtc = createdAtUtc
    };

    /// <summary>
    /// B17a: give back exactly what the customer paid (normally the deposit) for an order they cancelled
    /// before production. The unpaid balance was never collected, so it is never part of the refund.
    /// </summary>
    public static RefundRequest QueueForCancellation(Order order, DateTime createdAtUtc)
    {
        var reason = $"Khách hủy đơn {order.OrderNumber} trước khi sản xuất: hoàn số tiền đã thu " +
            $"{order.RefundableAmount:N0} {order.TotalPrice.Currency} (giá trị đơn {order.TotalPrice.Amount:N0} {order.TotalPrice.Currency}).";
        if (order.CancellationReason is { } given)
            reason = $"{reason} Lý do: {given}";

        return new RefundRequest
        {
            Id = Guid.NewGuid(),
            OrderId = order.Id,
            Source = CancellationSource,
            Amount = order.RefundableAmount,
            Currency = order.TotalPrice.Currency,
            PaymentTransactionId = order.PaymentTransactionId ?? "PAYMENT-REFERENCE-UNAVAILABLE",
            Reason = reason.Length <= 500 ? reason : reason[..500],
            CreatedAtUtc = createdAtUtc
        };
    }

    /// <summary>FR-ANAL-005: ops approves the queued refund. Only a Pending request can be decided.</summary>
    public Result Approve() => Decide("Approved");

    /// <summary>FR-ANAL-005: ops rejects the queued refund. Only a Pending request can be decided.</summary>
    public Result Reject() => Decide("Rejected");

    private Result Decide(string next)
    {
        if (Status != "Pending")
            return Result.Failure(Error.Conflict($"Yêu cầu hoàn tiền đã được xử lý (trạng thái hiện tại: {Status})."));

        Status = next;
        return Result.Success();
    }
}
