using System.Text.Json;
using Microsoft.Extensions.Configuration;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.Results;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;

public sealed record DeliveryAssessment(
    DateOnly EarliestDeliveryDate,
    DateOnly RequestedDeliveryDate,
    DateOnly PromisedDeliveryDate,
    bool CanMeetRequestedDate,
    int LastMileDays,
    DateOnly? EstimatedHubReadyDate = null,
    DateOnly? ExpectedDeliveryDate = null,
    DateOnly? ProductionCompleteDate = null,
    int? EstimatedPrintMinutes = null,
    int? LabTransitDays = null,
    int? HubProcessingDays = null,
    string? FeasibilityMessage = null);

/// <summary>Re-check live production capacity before promising delivery; quote dates are hub-ready estimates.</summary>
public sealed class OrderDeliveryService(IProductionCapacityProbe capacity, IDateTimeProvider clock, IConfiguration configuration)
{
    public async Task<Result<DeliveryAssessment>> AssessAsync(Quote quote, DateOnly requested, CancellationToken ct)
    {
        if (requested <= clock.Today)
            return Result.Failure<DeliveryAssessment>(Error.Validation("Ngày mong muốn phải sau ngày hiện tại."));

        var capacityResult = await ComputeCapacityAsync(quote, ct);
        if (capacityResult.IsFailure)
            return Result.Failure<DeliveryAssessment>(capacityResult.Error);

        var cap = capacityResult.Value;
        var canMeet = requested >= cap.EarliestDeliveryDate;
        var expected = canMeet ? requested : cap.EarliestDeliveryDate;
        var message = canMeet
            ? $"Ngày giao hàng khả thi. Ngày dự kiến có thể nhận hàng: {expected:dd/MM/yyyy}."
            : $"Không thể giao vào ngày {requested:dd/MM/yyyy} do thời gian sản xuất và vận chuyển. Ngày dự kiến có thể nhận hàng sớm nhất là {cap.EarliestDeliveryDate:dd/MM/yyyy}.";

        return Result.Success(new DeliveryAssessment(
            cap.EarliestDeliveryDate,
            requested,
            expected,
            canMeet,
            cap.LastMileDays,
            cap.EstimatedHubReadyDate,
            expected,
            cap.ProductionCompleteDate,
            cap.TotalPrintMinutes,
            cap.LabTransitDays,
            cap.HubProcessingDays,
            message));
    }

    public async Task<Result<DeliveryAssessment>> PreviewAsync(Quote quote, DateOnly? requested, CancellationToken ct)
    {
        var capacityResult = await ComputeCapacityAsync(quote, ct);
        if (capacityResult.IsFailure)
            return Result.Failure<DeliveryAssessment>(capacityResult.Error);

        var cap = capacityResult.Value;
        if (requested is null)
        {
            return Result.Success(new DeliveryAssessment(
                cap.EarliestDeliveryDate,
                cap.EarliestDeliveryDate,
                cap.EarliestDeliveryDate,
                true,
                cap.LastMileDays,
                cap.EstimatedHubReadyDate,
                cap.EarliestDeliveryDate,
                cap.ProductionCompleteDate,
                cap.TotalPrintMinutes,
                cap.LabTransitDays,
                cap.HubProcessingDays,
                $"Ngày dự kiến có thể nhận hàng sớm nhất là {cap.EarliestDeliveryDate:dd/MM/yyyy} (đã bao gồm thời gian sản xuất và vận chuyển)."));
        }

        if (requested.Value <= clock.Today)
        {
            return Result.Success(new DeliveryAssessment(
                cap.EarliestDeliveryDate,
                requested.Value,
                cap.EarliestDeliveryDate,
                false,
                cap.LastMileDays,
                cap.EstimatedHubReadyDate,
                cap.EarliestDeliveryDate,
                cap.ProductionCompleteDate,
                cap.TotalPrintMinutes,
                cap.LabTransitDays,
                cap.HubProcessingDays,
                $"Ngày giao hàng mong muốn phải sau ngày hiện tại. Ngày dự kiến có thể nhận hàng sớm nhất là {cap.EarliestDeliveryDate:dd/MM/yyyy}."));
        }

        var canMeet = requested.Value >= cap.EarliestDeliveryDate;
        var expected = canMeet ? requested.Value : cap.EarliestDeliveryDate;
        var message = canMeet
            ? $"Ngày giao hàng khả thi. Ngày dự kiến có thể nhận hàng: {expected:dd/MM/yyyy}."
            : $"Không thể giao vào ngày {requested.Value:dd/MM/yyyy} do thời gian sản xuất và vận chuyển. Ngày dự kiến có thể nhận hàng sớm nhất là {cap.EarliestDeliveryDate:dd/MM/yyyy}.";

        return Result.Success(new DeliveryAssessment(
            cap.EarliestDeliveryDate,
            requested.Value,
            expected,
            canMeet,
            cap.LastMileDays,
            cap.EstimatedHubReadyDate,
            expected,
            cap.ProductionCompleteDate,
            cap.TotalPrintMinutes,
            cap.LabTransitDays,
            cap.HubProcessingDays,
            message));
    }

    private sealed record CapacityBreakdown(
        DateOnly EarliestDeliveryDate,
        DateOnly EstimatedHubReadyDate,
        int LastMileDays,
        DateOnly? ProductionCompleteDate,
        int TotalPrintMinutes,
        int? LabTransitDays,
        int? HubProcessingDays);

    private async Task<Result<CapacityBreakdown>> ComputeCapacityAsync(Quote quote, CancellationToken ct)
    {
        if (quote.Items.Count == 0)
            return Result.Failure<CapacityBreakdown>(Error.Validation("Báo giá không có sản phẩm hợp lệ."));

        var lastMileDays = int.TryParse(configuration["Delivery:LastMileDays"], out var days) ? Math.Clamp(days, 1, 30) : 2;
        var hubReady = quote.PromisedDeliveryDate;
        TrialPlacementResult? limitingTrial = null;
        var totalPrintMinutes = 0;

        // Group by the frozen machine: different lines on the same machine must be trialled serially.
        foreach (var group in quote.Items.GroupBy(i => i.QuotedMachineId))
        {
            var lines = new List<TrialPlacementLine>();
            foreach (var item in group)
            {
                var itemPrintMinutes = Math.Max(1, item.EstimatedPrintMinutes * item.Quantity);
                var colors = new List<(string ColorCode, decimal Grams)>
                {
                    (item.Configuration.ColorCode, item.EstimatedMaterialGrams * item.Quantity)
                };
                PrintGrid.SharedKernel.ValueObjects.ProductionRequirements? requirements = null;

                if (item.CalculationJson is not null)
                {
                    using var json = JsonDocument.Parse(item.CalculationJson);
                    var root = json.RootElement;
                    if (TryGetPropertyCaseInsensitive(root, "PrintMinutes", out var pmEl) && pmEl.TryGetDecimal(out var pm) && pm > 0)
                        itemPrintMinutes = Math.Max(1, (int)decimal.Ceiling(pm));

                    if (TryGetPropertyCaseInsensitive(root, "Colors", out var colorsEl) && colorsEl.ValueKind == JsonValueKind.Array)
                    {
                        var parsed = new List<(string ColorCode, decimal Grams)>();
                        foreach (var c in colorsEl.EnumerateArray())
                        {
                            var code = TryGetPropertyCaseInsensitive(c, "ColorCode", out var codeEl) ? codeEl.GetString() : null;
                            var grams = TryGetPropertyCaseInsensitive(c, "Grams", out var gramsEl) && gramsEl.TryGetDecimal(out var g) ? g : 0m;
                            if (!string.IsNullOrWhiteSpace(code))
                                parsed.Add((code.Trim(), grams));
                        }
                        if (parsed.Count > 0)
                        {
                            colors = parsed
                                .GroupBy(c => c.ColorCode, StringComparer.OrdinalIgnoreCase)
                                .Select(g => (g.First().ColorCode, g.Sum(x => x.Grams)))
                                .ToList();
                        }
                    }

                    if (TryGetPropertyCaseInsensitive(root, "Requirements", out var frozen) && frozen.ValueKind == JsonValueKind.Object)
                        requirements = JsonSerializer.Deserialize<PrintGrid.SharedKernel.ValueObjects.ProductionRequirements>(frozen);
                }

                totalPrintMinutes += itemPrintMinutes;
                var first = true;
                foreach (var color in colors)
                {
                    lines.Add(new TrialPlacementLine(
                        item.BoundingWidthMm ?? 120,
                        item.BoundingDepthMm ?? 120,
                        item.BoundingHeightMm ?? 120,
                        item.Configuration.MaterialCode,
                        color.ColorCode,
                        item.Configuration.LayerHeightMm,
                        item.Configuration.ToleranceMm,
                        first ? itemPrintMinutes : 0,
                        color.Grams,
                        requirements is null ? item.QuotedMachineId : null,
                        requirements,
                        requirements is not null));
                    first = false;
                }
            }

            var trial = await capacity.FindEarliestFeasibleDeliveryAsync(lines, clock.UtcNow, ct);
            if (trial is null)
                return Result.Failure<CapacityBreakdown>(Error.Conflict("Hiện chưa đủ năng lực sản xuất. Vui lòng yêu cầu báo giá mới hoặc liên hệ điều phối."));

            if (trial.PromisedDeliveryDate > hubReady)
                hubReady = trial.PromisedDeliveryDate;

            if (limitingTrial is null || trial.PromisedDeliveryDate >= limitingTrial.PromisedDeliveryDate)
                limitingTrial = trial;
        }

        var earliest = hubReady.AddDays(lastMileDays);
        var productionCompleteDate = limitingTrial?.EstimatedPrintCompleteUtc is { } utc
            ? DateOnly.FromDateTime(utc)
            : (DateOnly?)null;

        return Result.Success(new CapacityBreakdown(
            earliest,
            hubReady,
            lastMileDays,
            productionCompleteDate,
            totalPrintMinutes,
            limitingTrial?.TransitDaysToHub,
            limitingTrial?.HubProcessingDays));
    }

    private static bool TryGetPropertyCaseInsensitive(JsonElement element, string propertyName, out JsonElement value)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            foreach (var prop in element.EnumerateObject())
            {
                if (string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase))
                {
                    value = prop.Value;
                    return true;
                }
            }
        }
        value = default;
        return false;
    }
}
