using PrintGrid.SharedKernel.Common;

namespace PrintGrid.Modules.Customer.Domain.Events;

public record QuoteDraftedEvent : DomainEvent;

/// <param name="WasSubmitted">True when Ops approved a quote the customer had submitted for review
/// (as opposed to the engine auto-approving a fresh calculation), i.e. the customer is waiting on it.</param>
public record QuoteApprovedEvent(
    Guid QuoteId = default,
    Guid CustomerId = default,
    bool WasSubmitted = false) : DomainEvent;
