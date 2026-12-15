using System.Globalization;
using MediatR;
using Microsoft.EntityFrameworkCore;
using PrintGrid.Api.Authorization;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Infrastructure.Shared.Persistence.Notifications;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Events;

namespace PrintGrid.Api.EventHandlers;

/// <summary>
/// In-app notifications for the customer's own actions and Ops decisions before production:
/// model upload and moderation, order placement, quote approval and the deposit. Production
/// and delivery updates are handled by <see cref="OrderNotificationHandler"/>.
/// </summary>
public sealed class CustomerActivityNotificationHandler(PrintGridDbContext db, UserNotificationSender sender) :
    INotificationHandler<ModelReviewRequestedEvent>,
    INotificationHandler<ModelReviewedEvent>,
    INotificationHandler<OrderPlacedEvent>,
    INotificationHandler<QuoteApprovedEvent>,
    INotificationHandler<OrderConfirmedEvent>
{
    private const string ModelType = "model";
    private const string OrderType = "order";
    private const string WorkQueueType = "work-queue";
    private static readonly CultureInfo Vietnamese = CultureInfo.GetCultureInfo("vi-VN");

    public async Task Handle(ModelReviewRequestedEvent notification, CancellationToken cancellationToken)
    {
        var name = notification.ModelName;
        var notifications = new List<UserNotification>
        {
            UserNotificationSender.Create(notification.CustomerId,
                notification.IsResubmission ? "Đã gửi duyệt lại model" : "Đã nhận model của bạn",
                $"Model \"{name}\" đang chờ PrintGrid kiểm duyệt nội dung. Bạn sẽ nhận thông báo khi có kết quả.",
                ModelType, "/models"),
        };
        await AddForRoleAsync(notifications, Roles.OpsManager,
            notification.IsResubmission ? "Model được gửi duyệt lại" : "Có model mới chờ kiểm duyệt",
            $"Model \"{name}\" đang chờ kiểm duyệt nội dung.",
            "/model-reviews", notification.CustomerId, cancellationToken);

        await sender.SendAsync(notifications, cancellationToken);
    }

    public Task Handle(ModelReviewedEvent notification, CancellationToken cancellationToken)
    {
        var name = notification.ModelName;
        var created = notification.Approved
            ? UserNotificationSender.Create(notification.CustomerId,
                "Model đã được duyệt",
                $"Model \"{name}\" đã được duyệt. Bạn có thể lấy báo giá và đặt in ngay.",
                ModelType, $"/models/{notification.ModelId}/order")
            : UserNotificationSender.Create(notification.CustomerId,
                "Model chưa được duyệt",
                $"Model \"{name}\" chưa được duyệt" +
                (string.IsNullOrWhiteSpace(notification.Reason) ? "." : $": {notification.Reason}.") +
                " Vui lòng chỉnh sửa và gửi lại.",
                ModelType, "/models");

        return sender.SendAsync([created], cancellationToken);
    }

    public async Task Handle(OrderPlacedEvent notification, CancellationToken cancellationToken)
    {
        var number = notification.OrderNumber;
        var lines = notification.LineCount > 1 ? $" gồm {notification.LineCount} sản phẩm" : string.Empty;
        var customerMessage = notification.AwaitingApproval
            ? $"Đơn {number}{lines} đang chờ PrintGrid duyệt báo giá. Bạn sẽ nhận thông báo khi đơn sẵn sàng thanh toán."
            : notification.DepositAmount > 0
                ? $"Vui lòng thanh toán tiền cọc {Money(notification.DepositAmount)} để xác nhận đơn {number}{lines} và bắt đầu sản xuất."
                : $"Vui lòng thanh toán để xác nhận đơn {number}{lines} và bắt đầu sản xuất.";

        var notifications = new List<UserNotification>
        {
            UserNotificationSender.Create(notification.CustomerId,
                notification.AwaitingApproval ? "Đã gửi đơn chờ duyệt" : "Đặt hàng thành công",
                customerMessage, OrderType, OrderLink(notification.OrderId)),
        };
        await AddForRoleAsync(notifications, Roles.OpsManager,
            notification.AwaitingApproval ? "Có báo giá mới chờ duyệt" : "Có đơn hàng mới",
            notification.AwaitingApproval
                ? $"Đơn {number}{lines} đang chờ duyệt báo giá."
                : $"Khách vừa đặt đơn {number}{lines}, đang chờ thanh toán cọc.",
            notification.AwaitingApproval ? "/quote-reviews" : "/ops/payments",
            notification.CustomerId, cancellationToken);

        await sender.SendAsync(notifications, cancellationToken);
    }

    public async Task Handle(QuoteApprovedEvent notification, CancellationToken cancellationToken)
    {
        // The engine approves fresh calculations on its own; only a quote the customer
        // submitted and is waiting on deserves a notification.
        if (!notification.WasSubmitted || notification.CustomerId == Guid.Empty) return;

        var order = await db.Set<Order>()
            .AsNoTracking()
            .Where(o => o.QuoteId == notification.QuoteId)
            .Select(o => new { o.Id, o.OrderNumber, o.DepositAmount })
            .FirstOrDefaultAsync(cancellationToken);

        var message = order is null
            ? "Báo giá của bạn đã được duyệt. Vui lòng thanh toán để xác nhận đơn."
            : order.DepositAmount > 0
                ? $"Đơn {order.OrderNumber} đã được duyệt. Vui lòng thanh toán tiền cọc {Money(order.DepositAmount)} để xác nhận đơn."
                : $"Đơn {order.OrderNumber} đã được duyệt. Vui lòng thanh toán để xác nhận đơn.";

        await sender.SendAsync([
            UserNotificationSender.Create(notification.CustomerId, "Báo giá đã được duyệt", message,
                OrderType, order is null ? "/orders" : OrderLink(order.Id)),
        ], cancellationToken);
    }

    public async Task Handle(OrderConfirmedEvent notification, CancellationToken cancellationToken)
    {
        if (notification.CustomerId == Guid.Empty) return;

        var number = string.IsNullOrWhiteSpace(notification.OrderNumber) ? "của bạn" : notification.OrderNumber;
        var notifications = new List<UserNotification>
        {
            UserNotificationSender.Create(notification.CustomerId,
                "Đã nhận thanh toán",
                $"Đơn {number} đã được xác nhận. PrintGrid đang xếp lịch sản xuất cho đơn của bạn.",
                OrderType, OrderLink(notification.OrderId)),
        };
        if (!notification.AutoAssign)
        {
            await AddForRoleAsync(notifications, Roles.OpsManager,
                "Đơn cần điều phối",
                $"Đơn {number} đã thanh toán cọc và cần được điều phối thủ công.",
                "/scheduling", notification.CustomerId, cancellationToken);
        }

        await sender.SendAsync(notifications, cancellationToken);
    }

    private async Task AddForRoleAsync(List<UserNotification> notifications, string role,
        string title, string message, string link, Guid actorId, CancellationToken cancellationToken)
    {
        foreach (var userId in await sender.UsersInRoleAsync(role, cancellationToken))
        {
            if (userId != actorId)
                notifications.Add(UserNotificationSender.Create(userId, title, message, WorkQueueType, link));
        }
    }

    private static string OrderLink(Guid orderId) => $"/orders/{orderId}";

    private static string Money(decimal amount) => $"{amount.ToString("N0", Vietnamese)} đ";
}
