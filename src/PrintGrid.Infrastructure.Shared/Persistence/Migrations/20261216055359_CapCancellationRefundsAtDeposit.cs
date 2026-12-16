using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PrintGrid.Infrastructure.Shared.Persistence.Migrations
{
    /// <summary>
    /// B17a data fix: a customer cancellation before production refunds the deposit paid, never more.
    /// Cancellation refunds queued before this rule (e.g. for legacy demo orders that recorded the full
    /// total as paid) are still pending with the full order value; cap them at the deposit.
    /// </summary>
    public partial class CapCancellationRefundsAtDeposit : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                WITH capped AS (
                    SELECT r."Id",
                           GREATEST(0, LEAST(o."PaidAmount", o."DepositAmount") - o."RefundedAmount") AS amount,
                           o."OrderNumber", o.total_amount, o.total_currency, o."CancellationReason"
                    FROM customer.refund_requests r
                    JOIN customer.orders o ON o."Id" = r."OrderId"
                    WHERE r."Source" = 'Cancellation' AND r."Status" = 'Pending'
                )
                UPDATE customer.refund_requests r
                SET "Amount" = c.amount,
                    "Reason" = LEFT(
                        'Khách hủy đơn ' || c."OrderNumber" || ' trước khi sản xuất: hoàn tiền cọc đã thu '
                        || to_char(c.amount, 'FM999,999,999,990') || ' ' || c.total_currency
                        || ' (giá trị đơn ' || to_char(c.total_amount, 'FM999,999,999,990') || ' ' || c.total_currency || ').'
                        || COALESCE(' Lý do: ' || c."CancellationReason", ''),
                        500)
                FROM capped c
                WHERE r."Id" = c."Id" AND c.amount < r."Amount";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Data fix only: the over-stated amounts are not restored.
        }
    }
}
