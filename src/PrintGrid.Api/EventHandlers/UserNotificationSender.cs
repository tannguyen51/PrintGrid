using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using PrintGrid.Api.Hubs;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Infrastructure.Shared.Persistence.Notifications;
using PrintGrid.Modules.Customer.Domain.Entities;

namespace PrintGrid.Api.EventHandlers;

/// <summary>
/// Stores in-app notifications and tells each recipient's open bells to refresh.
/// Notifications are a side effect of a change that is already committed, so a failure here
/// is logged and swallowed: it must never turn the customer's successful action into an error.
/// </summary>
public sealed class UserNotificationSender(
    PrintGridDbContext db,
    IHubContext<NotificationHub> hub,
    ILogger<UserNotificationSender> logger)
{
    private const int TitleMaxLength = 200;
    private const int MessageMaxLength = 1000;

    public Task<List<Guid>> UsersInRoleAsync(string role, CancellationToken cancellationToken) =>
        db.Set<Customer>()
            .AsNoTracking()
            .Where(user => user.Roles.Contains(role))
            .Select(user => user.Id)
            .ToListAsync(cancellationToken);

    public static UserNotification Create(Guid userId, string title, string message, string type, string? link) =>
        UserNotification.Create(userId, Truncate(title, TitleMaxLength), Truncate(message, MessageMaxLength), type, link);

    public async Task SendAsync(IReadOnlyCollection<UserNotification> notifications, CancellationToken cancellationToken)
    {
        if (notifications.Count == 0) return;

        try
        {
            db.UserNotifications.AddRange(notifications);
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Leave nothing half-added behind for the next save in this request scope.
            foreach (var notification in notifications)
                db.Entry(notification).State = EntityState.Detached;
            logger.LogError(ex, "Could not store {Count} in-app notification(s)", notifications.Count);
            return;
        }

        foreach (var userId in notifications.Select(n => n.UserId).Distinct())
        {
            try
            {
                await hub.Clients.Group(NotificationHub.UserGroup(userId))
                    .SendAsync("NotificationsUpdated", cancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // The bell still picks the notification up on its next fetch.
                logger.LogWarning(ex, "Could not push the notification refresh to user {UserId}", userId);
            }
        }
    }

    private static string Truncate(string value, int maxLength) =>
        value.Length <= maxLength ? value : string.Concat(value.AsSpan(0, maxLength - 1), "…");
}
