using MediatR;
using Microsoft.Extensions.Configuration;
using PrintGrid.Modules.Customer.Application.DTOs;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.SharedKernel.Interfaces;
using PrintGrid.SharedKernel.Results;

namespace PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;

/// <summary>
/// Cart checkout: several of the customer's own open quotes (typically one per model) become ONE
/// order, with one payment and one delivery. The quotes are combined into a new quote whose lines
/// keep their quoted prices; that quote then follows the ordinary order flow (delivery check,
/// Ops review for drafts, payment, scheduling of every line).
/// </summary>
public sealed record PreviewCartDeliveryQuery(Guid CustomerId, IReadOnlyList<Guid> QuoteIds, DateOnly? RequestedDeliveryDate)
    : IRequest<Result<DeliveryAssessment>>;

public sealed record PlaceCartOrderCommand(
    Guid CustomerId,
    IReadOnlyList<Guid> QuoteIds,
    string Street,
    string Ward,
    string District,
    string City,
    string PostalCode,
    bool AcceptTerms,
    DateOnly? RequestedDeliveryDate) : IRequest<Result<OrderDto>>;

/// <summary>Loads and checks the cart's quotes, and builds the quote to check out (not saved).</summary>
internal sealed class CartQuoteBuilder(IQuoteRepository quotes, IOrderRepository orders, IDateTimeProvider clock)
{
    public async Task<Result<(Quote Checkout, IReadOnlyList<Quote> Sources)>> BuildAsync(
        Guid customerId, IReadOnlyList<Guid>? quoteIds, CancellationToken ct)
    {
        var ids = (quoteIds ?? []).Distinct().ToList();
        if (ids.Count == 0)
            return Result.Failure<(Quote, IReadOnlyList<Quote>)>(Error.Validation("Giỏ hàng đang trống."));
        if (ids.Count > Quote.MaxCombinedQuotes)
            return Result.Failure<(Quote, IReadOnlyList<Quote>)>(Error.Validation($"Mỗi đơn gộp tối đa {Quote.MaxCombinedQuotes} báo giá."));

        var sources = new List<Quote>(ids.Count);
        foreach (var id in ids)
        {
            var quote = await quotes.GetByIdAsync(id, ct);
            // Someone else's quote is reported exactly like a missing one.
            if (quote is null || quote.CustomerId != customerId)
                return Result.Failure<(Quote, IReadOnlyList<Quote>)>(Error.NotFound("Quote", id));
            if (await orders.GetByQuoteIdAsync(quote.Id, ct) is not null)
                return Result.Failure<(Quote, IReadOnlyList<Quote>)>(Error.Conflict(
                    $"Báo giá #{quote.Id.ToString()[..8]} đã được dùng để đặt hàng. Hãy xóa khỏi giỏ."));
            sources.Add(quote);
        }

        // A single quote needs no combining: the cart checks it out as it is.
        if (sources.Count == 1)
            return Result.Success<(Quote, IReadOnlyList<Quote>)>((sources[0], []));

        var combined = Quote.Combine(customerId, sources, clock.UtcNow);
        return combined.IsFailure
            ? Result.Failure<(Quote, IReadOnlyList<Quote>)>(combined.Error)
            : Result.Success<(Quote, IReadOnlyList<Quote>)>((combined.Value, sources));
    }
}

public sealed class PreviewCartDeliveryQueryHandler(
    IQuoteRepository quotes, IOrderRepository orders, IDateTimeProvider clock, OrderDeliveryService delivery)
    : IRequestHandler<PreviewCartDeliveryQuery, Result<DeliveryAssessment>>
{
    public async Task<Result<DeliveryAssessment>> Handle(PreviewCartDeliveryQuery query, CancellationToken ct)
    {
        // The combined quote only lives in memory here: previewing never creates a quote.
        var cart = await new CartQuoteBuilder(quotes, orders, clock).BuildAsync(query.CustomerId, query.QuoteIds, ct);
        if (cart.IsFailure) return Result.Failure<DeliveryAssessment>(cart.Error);
        var checkout = cart.Value.Checkout;
        if (checkout.Status is not (Domain.Enums.QuoteStatus.Draft or Domain.Enums.QuoteStatus.Ready)
            || checkout.ExpiresAt is { } expires && expires <= clock.UtcNow)
            return Result.Failure<DeliveryAssessment>(Error.Conflict("Báo giá chưa sẵn sàng hoặc đã hết hạn."));
        return await delivery.PreviewAsync(checkout, query.RequestedDeliveryDate, ct);
    }
}

public sealed class PlaceCartOrderCommandHandler(
    IQuoteRepository quotes,
    IOrderRepository orders,
    IModelRepository models,
    IUnitOfWork unitOfWork,
    IDateTimeProvider clock,
    IConfiguration configuration,
    OrderDeliveryService delivery)
    : IRequestHandler<PlaceCartOrderCommand, Result<OrderDto>>
{
    public async Task<Result<OrderDto>> Handle(PlaceCartOrderCommand command, CancellationToken ct)
    {
        var placement = new PlaceOrderCommand(command.CustomerId, Guid.Empty, command.Street, command.Ward,
            command.District, command.City, command.PostalCode, command.AcceptTerms,
            RequestedDeliveryDate: command.RequestedDeliveryDate);
        // Same address, date and terms rules as a single-model order (the quote id is checked below).
        var validation = await new PlaceOrderCommandValidator().ValidateAsync(placement with { QuoteId = Guid.NewGuid() }, ct);
        if (!validation.IsValid)
            return Result.Failure<OrderDto>(Error.Validation(string.Join(" ", validation.Errors.Select(e => e.ErrorMessage))));

        var cart = await new CartQuoteBuilder(quotes, orders, clock).BuildAsync(command.CustomerId, command.QuoteIds, ct);
        if (cart.IsFailure) return Result.Failure<OrderDto>(cart.Error);
        var (checkout, sources) = cart.Value;

        // The combined quote, the consumed sources and the order are saved together by PlaceAsync.
        if (sources.Count > 0)
        {
            foreach (var source in sources)
            {
                var consumed = source.MarkMergedIntoOrder(clock.UtcNow);
                if (consumed.IsFailure) return Result.Failure<OrderDto>(consumed.Error);
            }
            await quotes.AddAsync(checkout, ct);
        }

        var placer = new PlaceOrderCommandHandler(quotes, orders, models, unitOfWork, clock, configuration, delivery);
        return await placer.PlaceAsync(checkout, placement with { QuoteId = checkout.Id }, ct);
    }
}
