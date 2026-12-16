using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using PrintGrid.Modules.Customer.Domain.Entities;

namespace PrintGrid.Modules.Customer.Infrastructure.Persistence.Configurations;

public class OrderConfiguration : IEntityTypeConfiguration<Order>
{
    public void Configure(EntityTypeBuilder<Order> builder)
    {
        builder.ToTable("orders", "customer");
        builder.HasKey(o => o.Id);

        builder.Property(o => o.OrderNumber).HasMaxLength(32).IsRequired();
        builder.HasIndex(o => o.OrderNumber).IsUnique();
        builder.HasIndex(o => new { o.CustomerId, o.Status });

        builder.Property(o => o.Status).HasConversion<string>().HasMaxLength(32).IsRequired();
        builder.Property(o => o.PaymentTransactionId).HasMaxLength(128);
        builder.Property(o => o.RequestedDeliveryDate);
        builder.Property(o => o.DispatchMode).HasMaxLength(16).HasDefaultValue("Manual");
        builder.Property(o => o.IsDelayed).IsRequired().HasDefaultValue(false);
        builder.Property(o => o.DeliveredAt);
        builder.Property(o => o.TrackingNumber).HasMaxLength(128);
        builder.Property(o => o.ContractNumber).HasMaxLength(64);
        builder.HasIndex(o => o.ContractNumber).IsUnique().HasFilter("\"ContractNumber\" IS NOT NULL");
        builder.Property(o => o.TermsAccepted).IsRequired().HasDefaultValue(false);
        builder.Property(o => o.TermsAcceptedAtUtc);
        builder.Property(o => o.ReceiptConfirmedBy);
        builder.Property(o => o.ReadyForPackingAtUtc);
        builder.Property(o => o.ConsolidatedShipmentId);
        builder.Property(o => o.RefundedAmount).HasPrecision(18, 2).HasDefaultValue(0m);
        builder.Property(o => o.DepositAmount).HasPrecision(18, 2).HasDefaultValue(0m);
        builder.Property(o => o.PaidAmount).HasPrecision(18, 2).HasDefaultValue(0m);
        builder.Property(o => o.PaymentMethod).HasMaxLength(50).HasDefaultValue("COD");
        builder.Property(o => o.IsCodConfirmed).HasDefaultValue(false);
        builder.Property(o => o.CodConfirmationRequestedAtUtc);
        builder.Property(o => o.CodConfirmationDeadlineUtc);
        builder.Property(o => o.CodConfirmationRequestCount).HasDefaultValue(0);
        builder.Property(o => o.CancelledAtUtc);
        builder.Property(o => o.CancellationReason).HasMaxLength(Order.CancellationReasonMaxLength);
        builder.HasIndex(o => o.ConsolidatedShipmentId);

        builder.OwnsOne(o => o.TotalPrice, price =>
        {
            price.Property(p => p.Amount).HasColumnName("total_amount").HasPrecision(18, 2).IsRequired();
            price.Property(p => p.Currency).HasColumnName("total_currency").HasMaxLength(3).IsRequired();
        });

        builder.OwnsOne(o => o.DeliveryAddress, address =>
        {
            address.Property(a => a.Street).HasColumnName("delivery_street").HasMaxLength(200).IsRequired();
            address.Property(a => a.Ward).HasColumnName("delivery_ward").HasMaxLength(100);
            address.Property(a => a.District).HasColumnName("delivery_district").HasMaxLength(100);
            address.Property(a => a.City).HasColumnName("delivery_city").HasMaxLength(100).IsRequired();
            address.Property(a => a.PostalCode).HasColumnName("delivery_postal_code").HasMaxLength(20);
            address.Property(a => a.Country).HasColumnName("delivery_country").HasMaxLength(2).IsRequired();
        });

        builder.HasMany(o => o.Items)
            .WithOne()
            .HasForeignKey(i => i.OrderId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Navigation(o => o.Items).UsePropertyAccessMode(PropertyAccessMode.Field);
        builder.Ignore(o => o.DomainEvents);
    }
}
