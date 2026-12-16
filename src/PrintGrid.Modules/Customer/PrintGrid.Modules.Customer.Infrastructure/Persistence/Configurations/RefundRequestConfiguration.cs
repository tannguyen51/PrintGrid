using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using PrintGrid.Modules.Customer.Domain.Entities;

namespace PrintGrid.Modules.Customer.Infrastructure.Persistence.Configurations;

public sealed class RefundRequestConfiguration : IEntityTypeConfiguration<RefundRequest>
{
    public void Configure(EntityTypeBuilder<RefundRequest> builder)
    {
        builder.ToTable("refund_requests", "customer");
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Amount).HasPrecision(18, 2);
        builder.Property(x => x.Currency).HasMaxLength(3).IsRequired();
        builder.Property(x => x.PaymentTransactionId).HasMaxLength(128).IsRequired();
        builder.Property(x => x.Reason).HasMaxLength(500).IsRequired();
        builder.Property(x => x.Status).HasMaxLength(24).IsRequired();
        builder.Property(x => x.Source).HasMaxLength(24).IsRequired().HasDefaultValue(RefundRequest.DateChangeSource);
        builder.HasIndex(x => x.DateChangeRequestId).IsUnique();
        // At most one cancellation refund per order, whatever the retry or double click.
        builder.HasIndex(x => x.OrderId).IsUnique()
            .HasFilter($"\"Source\" = '{RefundRequest.CancellationSource}'")
            .HasDatabaseName("IX_refund_requests_OrderId_Cancellation");
        builder.HasIndex(x => new { x.Status, x.CreatedAtUtc });
    }
}
