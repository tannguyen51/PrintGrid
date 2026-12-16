using PrintGrid.SharedKernel.Results;

namespace PrintGrid.SharedKernel.Interfaces;

/// <summary>
/// Lets the Customer module stop production for an order the customer cancels, without
/// depending on the Scheduling module (which owns the jobs).
/// </summary>
public interface IOrderProductionCanceller
{
    /// <summary>
    /// Cancels every production job of the given order items that has not started printing and
    /// releases the material a lab reserved for it. Fails without changing anything when any job
    /// has already started. Changes are only tracked: the caller saves them together with the order.
    /// </summary>
    /// <returns>The labs that had accepted or been offered one of the cancelled jobs.</returns>
    Task<Result<IReadOnlyList<Guid>>> CancelUnstartedAsync(
        IReadOnlyCollection<Guid> orderItemIds, string reason, CancellationToken cancellationToken);
}
