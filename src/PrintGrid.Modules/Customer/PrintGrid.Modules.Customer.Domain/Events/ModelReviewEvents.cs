using PrintGrid.SharedKernel.Common;

namespace PrintGrid.Modules.Customer.Domain.Events;

/// <summary>A model entered the Ops moderation queue: a new upload, or edited requirements/file.</summary>
public sealed record ModelReviewRequestedEvent(
    Guid ModelId,
    Guid CustomerId,
    string ModelName,
    bool IsResubmission) : DomainEvent;

/// <summary>Ops finished moderating a customer's model.</summary>
public sealed record ModelReviewedEvent(
    Guid ModelId,
    Guid CustomerId,
    string ModelName,
    bool Approved,
    string? Reason) : DomainEvent;
