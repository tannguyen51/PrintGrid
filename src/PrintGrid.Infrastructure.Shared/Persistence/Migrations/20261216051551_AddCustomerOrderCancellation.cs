using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PrintGrid.Infrastructure.Shared.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddCustomerOrderCancellation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<Guid>(
                name: "OrderItemId",
                schema: "customer",
                table: "refund_requests",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AlterColumn<Guid>(
                name: "DateChangeRequestId",
                schema: "customer",
                table: "refund_requests",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<string>(
                name: "Source",
                schema: "customer",
                table: "refund_requests",
                type: "character varying(24)",
                maxLength: 24,
                nullable: false,
                defaultValue: "DateChange");

            migrationBuilder.AddColumn<string>(
                name: "CancellationReason",
                schema: "customer",
                table: "orders",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "CancelledAtUtc",
                schema: "customer",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_refund_requests_OrderId_Cancellation",
                schema: "customer",
                table: "refund_requests",
                column: "OrderId",
                unique: true,
                filter: "\"Source\" = 'Cancellation'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_refund_requests_OrderId_Cancellation",
                schema: "customer",
                table: "refund_requests");

            migrationBuilder.DropColumn(
                name: "Source",
                schema: "customer",
                table: "refund_requests");

            migrationBuilder.DropColumn(
                name: "CancellationReason",
                schema: "customer",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "CancelledAtUtc",
                schema: "customer",
                table: "orders");

            migrationBuilder.AlterColumn<Guid>(
                name: "OrderItemId",
                schema: "customer",
                table: "refund_requests",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);

            migrationBuilder.AlterColumn<Guid>(
                name: "DateChangeRequestId",
                schema: "customer",
                table: "refund_requests",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);
        }
    }
}
