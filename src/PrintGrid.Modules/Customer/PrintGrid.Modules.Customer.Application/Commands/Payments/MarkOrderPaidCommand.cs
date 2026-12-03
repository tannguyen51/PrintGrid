using MediatR;
using PrintGrid.Modules.Customer.Application.DTOs;
using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.Results;

namespace PrintGrid.Modules.Customer.Application.Commands.Payments;

/// <summary>
/// FR-CUST-012 / BR-PAY-007/008 — ops records a received payment. When the amount is omitted the
/// full remaining balance is applied. Crossing the deposit threshold confirms the order and raises
/// the confirmation event (jobs only start after the deposit).
/// </summary>
public sealed record MarkOrderPaidCommand(Guid OrderId, decimal? Amount, string PaymentReference) : IRequest<Result<OrderPaymentDto>>;

public sealed class MarkOrderPaidCommandHandler(IOrderRepository orders, IUnitOfWork unitOfWork)
    : IRequestHandler<MarkOrderPaidCommand, Result<OrderPaymentDto>>
{
    public async Task<Result<OrderPaymentDto>> Handle(MarkOrderPaidCommand command, CancellationToken cancellationToken)
    {
        var order = await orders.GetByIdAsync(command.OrderId, cancellationToken);
        if (order is null)
            return Result.Failure<OrderPaymentDto>(Error.NotFound("Order", command.OrderId));

        if (string.IsNullOrWhiteSpace(command.PaymentReference))
            return Result.Failure<OrderPaymentDto>(Error.Validation("Mã tham chiếu giao dịch là bắt buộc."));

        var remaining = order.TotalPrice.Amount - order.PaidAmount;
        var amount = command.Amount ?? remaining;
        if (amount <= 0m)
            return Result.Failure<OrderPaymentDto>(Error.Validation("Đơn hàng đã được thanh toán đầy đủ."));

        if (order.Status != OrderStatus.Delivered && order.PaidAmount + amount > order.DepositAmount)
            return Result.Failure<OrderPaymentDto>(Error.Conflict(
                "Chỉ được ghi nhận tiền cọc trước khi giao hàng. Số tiền còn lại chỉ được ghi nhận sau khi đơn đã giao thành công."));

        var applied = order.ApplyPayment(amount, command.PaymentReference.Trim());
        if (applied.IsFailure)
            return Result.Failure<OrderPaymentDto>(applied.Error);

        await unitOfWork.SaveChangesAsync(cancellationToken);
        return Result.Success(PaymentMapping.ToDto(order));
    }
}

internal static class PaymentMapping
{
    internal static OrderPaymentDto ToDto(Domain.Entities.Order order)
    {
        var remaining = Math.Max(0m, order.TotalPrice.Amount - order.PaidAmount);
        var amountDue = order.IsDeposited ? remaining : Math.Max(0m, order.DepositAmount - order.PaidAmount);
        return new(order.IsDeposited, order.IsSettled, order.PaidAmount,
            order.TotalPrice.Amount, order.DepositAmount, remaining, amountDue,
            order.TotalPrice.Currency, SePayPaymentCode.ForOrder(order.Id));
    }
}
