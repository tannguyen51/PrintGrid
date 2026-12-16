using PrintGrid.SharedKernel.Common;

namespace PrintGrid.Modules.Customer.Domain.Events;

/// <summary>The customer cancelled their order before production (B17a).</summary>
/// <param name="PreviousStatus">The status the order was in when cancelled.</param>
/// <param name="RefundAmount">Everything the customer had paid, queued for a 100% refund (0 when unpaid).</param>
/// <param name="AffectedLabIds">Labs whose jobs for the order were stopped.</param>
public sealed record OrderCancelledEvent(
    Guid OrderId,
    Guid CustomerId,
    string OrderNumber,
    string PreviousStatus,
    decimal RefundAmount,
    string? Reason,
    IReadOnlyList<Guid> AffectedLabIds) : DomainEvent;

/// <summary>Ops paid money back to the customer for this order (cancellation or rejected date change).</summary>
public sealed record OrderRefundedEvent(
    Guid OrderId,
    Guid CustomerId,
    string OrderNumber,
    decimal Amount) : DomainEvent;
