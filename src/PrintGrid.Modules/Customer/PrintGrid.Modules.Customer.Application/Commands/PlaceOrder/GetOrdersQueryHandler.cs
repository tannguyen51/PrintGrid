using MediatR;
using PrintGrid.Modules.Customer.Application.DTOs;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.SharedKernel.Results;

namespace PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;

public class GetOrdersQueryHandler(IOrderRepository orders, IRefundRequestRepository refunds)
    : IRequestHandler<GetOrdersQuery, Result<IReadOnlyList<OrderDto>>>
{
    public async Task<Result<IReadOnlyList<OrderDto>>> Handle(GetOrdersQuery query, CancellationToken cancellationToken)
    {
        var orders1 = await orders.GetByCustomerAsync(query.CustomerId, cancellationToken);
        var pendingRefunds = await refunds.GetPendingAmountsByOrderAsync(
            orders1.Select(o => o.Id).ToList(), cancellationToken);
        var dtos = orders1.Select(o => Map(o, pendingRefunds.GetValueOrDefault(o.Id))).ToList();
        return Result.Success<IReadOnlyList<OrderDto>>(dtos);
    }

    internal static OrderDto Map(Domain.Entities.Order order, decimal pendingRefundAmount) => new(
        Id: order.Id,
        OrderNumber: order.OrderNumber,
        Status: order.Status.ToString(),
        TotalAmount: order.TotalPrice.Amount,
        Currency: order.TotalPrice.Currency,
        PromisedDeliveryDate: order.PromisedDeliveryDate,
        CreatedAt: order.CreatedAt,
        DepositAmount: order.DepositAmount,
        RefundedAmount: order.RefundedAmount,
        Items: order.Items.Select(i => new OrderItemDto(
            i.Id,
            i.ModelId,
            i.Quantity,
            i.Configuration.MaterialCode,
            i.Configuration.ColorCode,
            i.Configuration.LayerHeightMm,
            i.Configuration.InfillPercent,
            i.UnitPrice.Amount,
            i.TechConstraintsJson,
            i.ModelBindingKind,
            i.PinnedModelId,
            i.BindingLevel,
            i.ReferenceOrderLineId,
            ExtractColorCodes(i.CalculationJson, i.Configuration.ColorCode))).ToList(),
        RequestedDeliveryDate: order.RequestedDeliveryDate,
        DispatchMode: order.DispatchMode,
        PaymentMethod: order.PaymentMethod,
        IsCodConfirmed: order.IsCodConfirmed,
        CodConfirmationRequestedAtUtc: order.CodConfirmationRequestedAtUtc,
        CodConfirmationDeadlineUtc: order.CodConfirmationDeadlineUtc,
        PaidAmount: order.PaidAmount,
        CancelledAtUtc: order.CancelledAtUtc,
        CancellationReason: order.CancellationReason,
        PendingRefundAmount: pendingRefundAmount,
        CanCancel: order.CanBeCancelledByCustomer,
        CancellationRefundAmount: order.CanBeCancelledByCustomer ? order.CancellationRefundAmount : 0m);

    private static IReadOnlyList<string> ExtractColorCodes(string? calculationJson, string fallbackColor)
    {
        if (!string.IsNullOrWhiteSpace(calculationJson))
        {
            try
            {
                using var doc = System.Text.Json.JsonDocument.Parse(calculationJson);
                foreach (var prop in doc.RootElement.EnumerateObject())
                {
                    if (string.Equals(prop.Name, "Colors", StringComparison.OrdinalIgnoreCase)
                        && prop.Value.ValueKind == System.Text.Json.JsonValueKind.Array)
                    {
                        var codes = prop.Value.EnumerateArray()
                            .Select(c => c.EnumerateObject()
                                .FirstOrDefault(p => string.Equals(p.Name, "ColorCode", StringComparison.OrdinalIgnoreCase))
                                .Value.GetString())
                            .Where(c => !string.IsNullOrWhiteSpace(c))
                            .Select(c => c!)
                            .ToList();
                        if (codes.Count > 0) return codes;
                    }
                }
            }
            catch { /* fallback */ }
        }
        return [fallbackColor];
    }
}
