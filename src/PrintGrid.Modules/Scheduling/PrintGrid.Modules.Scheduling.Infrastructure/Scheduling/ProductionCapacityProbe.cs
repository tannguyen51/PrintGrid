using Microsoft.EntityFrameworkCore;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Scheduling.Domain.Entities;
using PrintGrid.Modules.Scheduling.Domain.Enums;
using PrintGrid.Modules.Scheduling.Domain.ValueObjects;
using PrintGrid.SharedKernel.Interfaces;

namespace PrintGrid.Modules.Scheduling.Infrastructure.Scheduling;

/// <summary>
/// FR-SCHED-005 speculative placement: answers "earliest feasible delivery" by running a
/// trial (read-only — commits nothing, touches no real job) across every capable machine's
/// booked windows, then adds lab→hub transit and a hub processing buffer (BR-SCHED-001
/// backward scheduling basis). Null result = no machine in the network can produce it.
/// </summary>
public class ProductionCapacityProbe(PrintGridDbContext context) : IProductionCapacityProbe
{
    /// <summary>Hub days for QC + consolidation between arrival and ship-out (cfg in FR-ADMIN-002 later).</summary>
    private const int _hubProcessingDays = 1;

    private static readonly JobStatus[] _blockingStatuses =
    [
        JobStatus.Assigned, JobStatus.Accepted, JobStatus.InProgress
    ];

    public async Task<TrialPlacementResult?> FindEarliestFeasibleDeliveryAsync(
        IReadOnlyList<TrialPlacementLine> lines,
        DateTime notBeforeUtc,
        CancellationToken cancellationToken = default)
    {
        if (lines.Count == 0) return null;

        var specs = new List<JobSpecification>();
        foreach (var line in lines)
        {
            if (!TryBuildSpec(line, out var spec)) return null; // malformed geometry/spec input
            specs.Add(spec);
        }

        var labs = await context.Set<Lab>()
            .Include(l => l.Machines)
            .Where(l => l.IsActive && l.Status == LabStatus.Active && l.IsInGoodStanding)
            .ToListAsync(cancellationToken);

        var cappedLabIds = labs
            .Where(l => l.MaxConcurrentJobs.HasValue)
            .Select(l => l.Id)
            .ToList();
        if (cappedLabIds.Count > 0)
        {
            var activeCounts = await context.Set<Job>()
                .Where(j => j.LabId != null
                            && cappedLabIds.Contains(j.LabId.Value)
                            && _blockingStatuses.Contains(j.Status))
                .GroupBy(j => j.LabId!.Value)
                .Select(g => new { LabId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.LabId, x => x.Count, cancellationToken);

            labs = labs
                .Where(l => !l.MaxConcurrentJobs.HasValue
                    || !activeCounts.TryGetValue(l.Id, out var activeCount)
                    || activeCount < l.MaxConcurrentJobs.Value)
                .ToList();
        }

        var candidates = labs
            .Where(l => l is { IsDeclarationComplete: true, IsInGoodStanding: true })
            .SelectMany(l => l.Machines.Select(m => (Lab: l, Machine: m)))
            .Where(x => (x.Machine.Status is MachineStatus.Idle or MachineStatus.Printing)
                        && !x.Machine.IsInMaintenanceAt(notBeforeUtc))
            .ToList();

        if (candidates.Count == 0) return null;

        var machineIds = candidates.Select(x => x.Machine.Id).ToList();
        var bookedRows = await context.Set<Job>()
            .Where(j => j.MachineId != null
                        && machineIds.Contains(j.MachineId.Value)
                        && _blockingStatuses.Contains(j.Status)
                        && j.PlannedEndUtc != null
                        && j.PlannedEndUtc > notBeforeUtc)
            .Select(j => new { j.MachineId, j.PlannedStartUtc, j.PlannedEndUtc })
            .ToListAsync(cancellationToken);

        var bookedByMachine = bookedRows
            .GroupBy(r => r.MachineId!.Value)
            .ToDictionary(
                g => g.Key,
                g => g.OrderBy(r => r.PlannedStartUtc)
                      .Select(r => (Start: r.PlannedStartUtc!.Value, End: r.PlannedEndUtc!.Value))
                      .ToList());

        TrialPlacementResult? best = null;

        foreach (var (lab, machine) in candidates)
        {
            if (lines.Any(l => l.RequiredMachineId.HasValue && l.RequiredMachineId != machine.Id)) continue;
            if (!specs.All(machine.Supports)) continue;
            if (lines.GroupBy(l => new { l.MaterialCode, l.ColorCode }).Any(g =>
                !lab.HasStock(g.Key.MaterialCode, g.Key.ColorCode, g.Sum(l => l.TotalGrams)))) continue;

            var windows = bookedByMachine.TryGetValue(machine.Id, out var w)
                ? [.. w]
                : new List<(DateTime Start, DateTime End)>();
            if (machine is { MaintenanceFromUtc: not null, MaintenanceUntilUtc: not null } && machine.MaintenanceUntilUtc.Value > notBeforeUtc)
            {
                windows.Add((machine.MaintenanceFromUtc.Value, machine.MaintenanceUntilUtc.Value));
                windows.Sort((a, b) => a.Start.CompareTo(b.Start));
            }
            var cursor = notBeforeUtc;

            foreach (var (line, _) in lines.Zip(specs))
            {
                var duration = TimeSpan.FromMinutes(line.RequiredMachineId.HasValue ? line.TotalMinutes
                    : line.TotalMinutes / (double)machine.SpeedFactor);
                foreach (var (start, end) in windows)
                {
                    if (start - cursor >= duration) break;   // fits in this gap
                    if (end > cursor) cursor = end;   // pushed past it
                }
                cursor = cursor.Add(duration);                      // serial production per machine
            }

            var promised = DateOnly.FromDateTime(cursor).AddDays(lab.TransitDaysToHub + _hubProcessingDays);

            if (best is null || promised < best.PromisedDeliveryDate)
            {
                // Internal basis keeps the lab/machine identity for Ops and the decision log.
                var internalBasis =
                    $"In xong ước tính {cursor:dd/MM HH:mm} UTC tại {lab.Name} · máy {machine.Name}, " +
                    $"cộng {lab.TransitDaysToHub} ngày vận chuyển về hub + {_hubProcessingDays} ngày hub xử lý";

                // Customer-facing summary: district/city only — never the lab name, machine
                // name or street address (the customer must not be able to identify the shop).
                var location = string.IsNullOrWhiteSpace(lab.District)
                    ? lab.City
                    : $"{lab.District}, {lab.City}";
                var customerBasis =
                    $"In tại {location} — hoàn tất dự kiến {cursor:dd/MM HH:mm} UTC; " +
                    $"cộng {lab.TransitDaysToHub} ngày vận chuyển về hub";

                best = new TrialPlacementResult(
                    promised,
                    internalBasis,
                    customerBasis,
                    EstimatedPrintCompleteUtc: cursor,
                    TransitDaysToHub: lab.TransitDaysToHub,
                    HubProcessingDays: _hubProcessingDays);
            }
        }

        return best;
    }

    private static bool TryBuildSpec(TrialPlacementLine line, out JobSpecification spec)
    {
        spec = null!;
        try
        {
            var technology = line.MaterialCode.Equals("RESIN", StringComparison.OrdinalIgnoreCase)
                ? PrintTechnology.Sla
                : PrintTechnology.Fdm;

            spec = JobSpecification.Create(
                BuildVolume.Create(line.PartWidthMm, line.PartDepthMm, line.PartHeightMm),
                line.MaterialCode,
                line.ColorCode,
                line.LayerHeightMm,
                line.ToleranceMm,
                technology,
                Math.Max(line.TotalGrams, 0.1m));
            return true;
        }
        catch (ArgumentException)
        {
            return false;
        }
    }
}
