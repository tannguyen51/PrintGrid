using PrintGrid.SharedKernel.Common;

namespace PrintGrid.Modules.Customer.Domain.Events;

/// <summary>A customer placed an order: either awaiting Ops review of its quote, or awaiting the deposit.</summary>
public sealed record OrderPlacedEvent(
    Guid OrderId,
    Guid CustomerId,
    string OrderNumber,
    bool AwaitingApproval,
    int LineCount,
    decimal DepositAmount) : DomainEvent;
