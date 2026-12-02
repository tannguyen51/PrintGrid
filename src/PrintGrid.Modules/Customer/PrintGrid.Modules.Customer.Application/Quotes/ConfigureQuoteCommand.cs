using System.Text.Json;
using MediatR;
using PrintGrid.Modules.Customer.Application.DTOs;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.Modules.Customer.Domain.ValueObjects;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.Results;
using PrintGrid.SharedKernel.ValueObjects;

namespace PrintGrid.Modules.Customer.Application.Quotes;

public sealed record ConfigureQuoteCommand(Guid CustomerId, Guid QuoteId, int Quantity, bool UsePinnedModel,
    int? AutomaticQuantity = null, int? PinnedQuantity = null, bool? PinningEnabled = null)
    : IRequest<Result<QuoteDto>>;

public sealed class ConfigureQuoteCommandHandler(IQuoteRepository quotes, IUnitOfWork unitOfWork,
    IProductionCapacityProbe capacity, IDateTimeProvider clock, ICommercialPolicyProvider policyProvider, IOrderRepository orders)
    : IRequestHandler<ConfigureQuoteCommand, Result<QuoteDto>>
{
    public async Task<Result<QuoteDto>> Handle(ConfigureQuoteCommand command, CancellationToken ct)
    {
        if (command.Quantity is < 1 or > 100 || command.AutomaticQuantity is < 1 or > 100 || command.PinnedQuantity is < 1 or > 100)
            return Fail("Số lượng phải từ 1 đến 100.");
        if ((command.UsePinnedModel ? command.PinnedQuantity : command.AutomaticQuantity) is { } selectedQuantity
            && selectedQuantity != command.Quantity)
            return Fail("Số lượng phương án đang chọn không khớp số lượng đặt in.");
        if (command.UsePinnedModel && command.PinningEnabled == false)
            return Fail("Không thể đặt in theo model chỉ định khi đã tắt tùy chọn bắt buộc model.");
        var source = await quotes.GetByIdAsync(command.QuoteId, ct);
        if (source is null) return Result.Failure<QuoteDto>(Error.NotFound("Quote", command.QuoteId));
        if (source.CustomerId != command.CustomerId)
            return Result.Failure<QuoteDto>(Error.Forbidden("Quote belongs to another customer"));
        if (source.Status is not (QuoteStatus.Draft or QuoteStatus.Ready)
            || source.ExpiresAt <= clock.UtcNow || source.AdjustmentReason is not null)
            return Fail("Báo giá không còn có thể thay đổi. Vui lòng lấy báo giá mới.");
        if (await orders.GetByQuoteIdAsync(source.Id, ct) is not null)
            return Result.Failure<QuoteDto>(Error.Conflict("Báo giá đã được dùng để đặt hàng, không thể thay đổi số lượng."));
        if (source.Items.Count != 1)
            return Fail("Vui lòng lấy báo giá cho 1 sản phẩm trước khi thay đổi số lượng.");
        var original = source.Items.Single();
        if (original.CalculationJson is null)
            return Fail("Báo giá cũ chưa có dữ liệu tính giá chi tiết. Vui lòng lấy báo giá mới.");
        var frozen = JsonSerializer.Deserialize<QuotePriceBreakdown>(original.CalculationJson)!;
        var basis = frozen.ConfigurationBasis ?? new QuoteConfigurationBasis(
            frozen.Requirements?.PinnedModelId is not null ? UnitOption(frozen.UnpinnedCalculation) : UnitOption(frozen),
            frozen.Requirements?.PinnedModelId is not null ? UnitOption(frozen) : null,
            original.Quantity, original.Quantity);
        basis = basis with
        {
            AutomaticQuantity = command.UsePinnedModel ? command.AutomaticQuantity ?? basis.AutomaticQuantity : command.Quantity,
            PinnedQuantity = command.UsePinnedModel ? command.Quantity : command.PinnedQuantity ?? basis.PinnedQuantity,
            PinningEnabled = command.PinningEnabled ?? (command.UsePinnedModel || (basis.PinningEnabled ?? (basis.Pinned is not null)))
        };
        var pinned = basis.Pinned?.Requirements?.PinnedModelId;
        if (command.UsePinnedModel && !pinned.HasValue)
            return Fail("Báo giá chưa có phương án cho model máy đã chọn.");
        var selected = command.UsePinnedModel ? basis.Pinned : basis.Automatic;
        if (selected is null) return Fail("Báo giá cũ chưa lưu phương án tự chọn máy. Vui lòng lấy báo giá mới.");
        var unit = selected;
        var calculation = SlicedQuotePricing.Repeat(unit, command.Quantity) with
        {
            SizeCode = frozen.SizeCode, ConfigurationBasis = basis,
            UnpinnedCalculation = command.UsePinnedModel && basis.Automatic is { } automatic
                ? SlicedQuotePricing.Repeat(automatic, basis.AutomaticQuantity) : null
        };
        var placement = await Place(calculation);
        if (placement is null)
            return Result.Failure<QuoteDto>(Error.Conflict("Chưa có lịch khả thi cho số lượng và phương án đã chọn. Hãy giảm số lượng hoặc đổi phương án."));

        var alternative = calculation.UnpinnedCalculation;
        var alternativePlacement = alternative is null ? null : await Place(alternative);
        var policy = await policyProvider.GetActiveAsync(ct);
        var quote = Quote.CreatePending(source.CustomerId, TimeSpan.FromHours(policy.QuoteValidityHours));
        // EF owns this value object per item; sharing the tracked source instance would reparent its key.
        var configuration = PrintConfiguration.Create(original.Configuration.MaterialCode, original.Configuration.ColorCode,
            original.Configuration.LayerHeightMm, original.Configuration.InfillPercent, original.Configuration.ToleranceMm);
        var item = quote.AddItem(original.ModelId, command.Quantity, configuration,
            Money.Of(unit.TotalAmount, source.TotalPrice.Currency), (int)decimal.Ceiling(unit.PrintMinutes),
            unit.Colors.Sum(c => c.Grams), unit.MaterialAmount, unit.MachineAmount,
            unit.WidthMm, unit.DepthMm, unit.HeightMm);
        // Capacity is checked against the frozen requirements, allowing another machine of the same model.
        item.FreezeCalculation(JsonSerializer.Serialize(calculation), calculation.TotalAmount);
        if (calculation.ProfileId is { } profile)
            item.FreezePinchData(profile, calculation.ProfileVersion ?? "", calculation.PinSurchargeCoefficient,
                (long)(alternative?.TotalAmount ?? calculation.TotalAmount),
                alternativePlacement?.PromisedDeliveryDate ?? placement.PromisedDeliveryDate);
        if (command.UsePinnedModel)
            quote.SetPinnedModelContext(calculation.PinSurchargeCoefficient, pinned,
                alternative is null ? null : (long)alternative.TotalAmount, alternativePlacement?.PromisedDeliveryDate);
        var drafted = quote.MarkDraft(placement.PromisedDeliveryDate, source.PricingVersion, placement.Basis, placement.CustomerBasis);
        if (drafted.IsFailure) return Result.Failure<QuoteDto>(drafted.Error);
        if (policy.AutoLaneThreshold > 0 && calculation.TotalAmount < policy.AutoLaneThreshold
            && !OrderRoutingPolicy.RequiresManualDispatch(command.Quantity))
        {
            var approved = quote.Approve(null, calculation.TotalAmount, placement.PromisedDeliveryDate, null,
                clock.UtcNow, TimeSpan.FromHours(policy.QuoteValidityHours), true, 0);
            if (approved.IsFailure) return Result.Failure<QuoteDto>(approved.Error);
        }
        var revised = source.ApplyConfiguration(quote, clock.UtcNow);
        if (revised.IsFailure) return Result.Failure<QuoteDto>(revised.Error);
        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success(QuoteMappings.ToCustomerDto(source));

        static QuotePriceBreakdown? UnitOption(QuotePriceBreakdown? price) => price is null ? null
            : SlicedQuotePricing.Repeat(price, 1) with { UnpinnedCalculation = null, ConfigurationBasis = null };

        Task<TrialPlacementResult?> Place(QuotePriceBreakdown price) => capacity.FindEarliestFeasibleDeliveryAsync(
            price.Colors.Select((color, index) => new TrialPlacementLine(price.WidthMm, price.DepthMm, price.HeightMm,
                original.Configuration.MaterialCode, color.ColorCode, original.Configuration.LayerHeightMm,
                original.Configuration.ToleranceMm, index == 0 ? (int)decimal.Ceiling(price.PrintMinutes) : 0,
                color.Grams, null, price.Requirements, true)).ToList(), clock.UtcNow, ct);
    }

    private static Result<QuoteDto> Fail(string message) => Result.Failure<QuoteDto>(Error.Validation(message));
}
