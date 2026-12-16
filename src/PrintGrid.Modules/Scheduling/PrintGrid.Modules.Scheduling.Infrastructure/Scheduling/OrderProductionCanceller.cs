using Microsoft.EntityFrameworkCore;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Scheduling.Domain.Entities;
using PrintGrid.Modules.Scheduling.Domain.Enums;
using PrintGrid.Modules.Scheduling.Domain.Repositories;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.Results;

namespace PrintGrid.Modules.Scheduling.Infrastructure.Scheduling;

/// <summary>
/// Stops the production of an order the customer cancelled before printing (B17a): every unstarted
/// job is cancelled and the material its lab reserved on acceptance goes back into stock.
/// Cancelled jobs drop out of machine capacity, so the freed slots are offered to other orders.
/// </summary>
public sealed class OrderProductionCanceller(PrintGridDbContext context, ILabRepository labs) : IOrderProductionCanceller
{
    public async Task<Result<IReadOnlyList<Guid>>> CancelUnstartedAsync(
        IReadOnlyCollection<Guid> orderItemIds, string reason, CancellationToken cancellationToken)
    {
        var jobs = await context.Set<Job>()
            .Where(job => orderItemIds.Contains(job.OrderItemId) && job.Status != JobStatus.Cancelled)
            .ToListAsync(cancellationToken);

        // Check every job before touching any, so a refusal leaves the whole order untouched.
        var started = jobs.FirstOrDefault(job =>
            job.Status is not (JobStatus.Pending or JobStatus.Assigned or JobStatus.Accepted or JobStatus.Reassigned));
        if (started is not null)
        {
            return Result.Failure<IReadOnlyList<Guid>>(Error.Conflict(
                "Đơn đã bắt đầu được in nên không thể tự hủy. Vui lòng liên hệ PrintGrid để được hỗ trợ."));
        }

        var affectedLabs = new HashSet<Guid>();
        foreach (var job in jobs)
        {
            var labId = job.LabId;
            var cancelled = job.CancelBeforeProduction(reason);
            if (cancelled.IsFailure) return Result.Failure<IReadOnlyList<Guid>>(cancelled.Error);
            if (labId is not { } id) continue;

            affectedLabs.Add(id);
            var lab = await labs.GetByIdAsync(id, cancellationToken);
            lab?.ReleaseMaterial(job.Id);
        }

        return Result.Success<IReadOnlyList<Guid>>(affectedLabs.ToList());
    }
}
