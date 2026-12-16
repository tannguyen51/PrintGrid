using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PrintGrid.Api.Authorization;
using PrintGrid.Modules.Customer.Application.Commands.CancelOrder;
using PrintGrid.Modules.Customer.Application.Commands.PlaceOrder;
using PrintGrid.Modules.Customer.Application.Commands.ReprintRequests;
using PrintGrid.Modules.Customer.Application.Commands.Shipment;
using PrintGrid.Api.Payments;
using PrintGrid.Infrastructure.Shared.Persistence;

namespace PrintGrid.Api.Controllers;

[ApiController]
[Route("api/v1/orders")]
[Authorize]
public class OrdersController(ISender sender,
    PrintGrid.Modules.Customer.Domain.Repositories.IQuoteRepository quotes,
    OrderDeliveryService delivery, PrintGridDbContext db) : ControllerBase
{
    [HttpPost("delivery-preview")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> PreviewDelivery(DeliveryPreviewRequest request, CancellationToken ct)
    {
        var quote = await quotes.GetByIdAsync(request.QuoteId, ct);
        if (quote is null) return NotFound();
        if (quote.CustomerId != User.GetCustomerId()) return Forbid();
        var isReady = quote.Status == PrintGrid.Modules.Customer.Domain.Enums.QuoteStatus.Ready
            && (quote.ExpiresAt is null || quote.ExpiresAt > DateTime.UtcNow);
        var isDraft = quote.Status == PrintGrid.Modules.Customer.Domain.Enums.QuoteStatus.Draft;
        if (!isReady && !isDraft)
            return Conflict(new { error = new { code = "conflict", message = "Báo giá chưa sẵn sàng hoặc đã hết hạn." } });

        var result = await delivery.PreviewAsync(quote, request.RequestedDeliveryDate, ct);
        if (result.IsSuccess) return Ok(result.Value);
        var status = result.Error.Code == "conflict" ? StatusCodes.Status409Conflict : StatusCodes.Status400BadRequest;
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });
    }
    /// <summary>Cart checkout: delivery dates for several quotes produced and shipped as one order.</summary>
    [HttpPost("cart/delivery-preview")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> PreviewCartDelivery(CartDeliveryPreviewRequest request, CancellationToken ct)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();
        var result = await sender.Send(new PreviewCartDeliveryQuery(customerId.Value, request.QuoteIds ?? [], request.RequestedDeliveryDate), ct);
        return result.IsSuccess ? Ok(result.Value) : ErrorResult(result.Error);
    }

    /// <summary>Cart checkout: place one order for several quotes (one payment, one delivery).</summary>
    [HttpPost("cart")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> PlaceCartOrder([FromBody] PlaceCartOrderRequest request, CancellationToken ct)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();
        if (!User.HasClaim(c => c is { Type: "email_verified", Value: "true" }))
            return StatusCode(403, new { error = new { code = "EMAIL_NOT_VERIFIED", message = "Please verify your email to place an order." } });

        var result = await sender.Send(new PlaceCartOrderCommand(customerId.Value, request.QuoteIds ?? [],
            request.Street, request.Ward, request.District, request.City, request.PostalCode,
            request.AcceptTerms, request.RequestedDeliveryDate), ct);
        return result.IsSuccess
            ? CreatedAtAction(nameof(PlaceOrder), new { id = result.Value.Id }, result.Value)
            : ErrorResult(result.Error);
    }

    private ObjectResult ErrorResult(PrintGrid.SharedKernel.Results.Error error) => StatusCode(error.Code switch
    {
        "not_found" => StatusCodes.Status404NotFound,
        "forbidden" => StatusCodes.Status403Forbidden,
        "conflict" => StatusCodes.Status409Conflict,
        _ => StatusCodes.Status400BadRequest
    }, new { error = new { code = error.Code, message = error.Message } });

    [HttpGet]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> GetOrders(CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new GetOrdersQuery(customerId.Value), cancellationToken);
        return result.IsFailure ? BadRequest(result.Error) : Ok(result.Value);
    }

    [HttpGet("{id:guid}/timeline")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> GetOrderTimeline(Guid id, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new GetOrderTimelineQuery(id, customerId.Value), cancellationToken);
        return result.IsFailure ? BadRequest(result.Error) : Ok(result.Value);
    }

    /// <summary>
    /// B17a: the customer cancels their own order before production. Anything already paid is
    /// (normally the deposit) is queued for a refund of exactly that amount, paid back by Ops.
    /// </summary>
    [HttpPost("{id:guid}/cancel")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> CancelOrder(Guid id, [FromBody] CancelOrderRequest? request, CancellationToken ct)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new CancelOrderCommand(customerId.Value, id, request?.Reason), ct);
        return result.IsSuccess ? Ok(result.Value) : ErrorResult(result.Error);
    }

    [HttpPost("{id:guid}/confirm-receipt")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> ConfirmReceipt(Guid id, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new ConfirmOrderReceiptCommand(id, customerId.Value), cancellationToken);
        if (!result.IsFailure) return NoContent();
        var status = result.Error.Code switch
        {
            "not_found" => StatusCodes.Status404NotFound,
            "conflict" => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status400BadRequest,
        };
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });
    }

    /// <summary>
    /// Customer confirms or rejects COD (Cash on Delivery) receipt.
    /// Called when customer receives notification that order is ready for delivery.
    /// Customer has 24h to confirm (BR-PAY-008 COD model).
    /// </summary>
    [HttpPost("{id:guid}/cod-confirm")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> ConfirmCodReceipt(
        Guid id,
        [FromBody] ConfirmCodReceiptRequest request,
        CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        await using var transaction = await CodOrderTransaction.BeginAsync(db, id, cancellationToken);
        var result = await sender.Send(new ConfirmCodReceiptCommand(id, request.Accepted, customerId.Value), cancellationToken);
        if (!result.IsFailure)
        {
            if (transaction is not null) await transaction.CommitAsync(cancellationToken);
            return Ok(new { message = request.Accepted ? "Đã xác nhận sẽ nhận hàng COD." : "Đã từ chối nhận hàng và hủy đơn." });
        }
        var status = result.Error.Code switch
        {
            "not_found" => StatusCodes.Status404NotFound,
            "conflict" => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status400BadRequest,
        };
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });
    }

    /// <summary>
    /// Hub/ops requests COD confirmation from customer.
    /// Called automatically when order enters QualityCheck status, or manually by ops.
    /// Sets 24h deadline for customer to respond.
    /// </summary>
    [HttpPost("{id:guid}/request-cod-confirmation")]
    [Authorize(Roles = $"{Roles.HubFulfillment},{Roles.HubQc},{Roles.OpsManager}")]
    public async Task<IActionResult> RequestCodConfirmation(Guid id, CancellationToken cancellationToken)
    {
        await using var transaction = await CodOrderTransaction.BeginAsync(db, id, cancellationToken);
        var result = await sender.Send(new RequestCodConfirmationCommand(id), cancellationToken);
        if (!result.IsFailure)
        {
            if (transaction is not null) await transaction.CommitAsync(cancellationToken);
            return Ok(new { message = "Đã yêu cầu khách hàng xác nhận nhận hàng COD." });
        }
        var status = result.Error.Code switch
        {
            "not_found" => StatusCodes.Status404NotFound,
            "conflict" => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status400BadRequest,
        };
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });
    }

    [HttpPost]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> PlaceOrder(
        [FromBody] PlaceOrderRequest request,
        CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var isEmailVerified = User.HasClaim(c => c is { Type: "email_verified", Value: "true" });
        if (!isEmailVerified)
        {
            return StatusCode(403, new { error = new { code = "EMAIL_NOT_VERIFIED", message = "Please verify your email to place an order." } });
        }

        var result = await sender.Send(
            new PlaceOrderCommand(
                customerId.Value,
                request.QuoteId,
                request.Street,
                request.Ward,
                request.District,
                request.City,
                request.PostalCode,
                request.AcceptTerms,
                request.TechConstraintsJson,
                request.ModelBindingKind,
                request.PinnedModelId,
                request.ReferenceLineId,
                request.RequestedDeliveryDate),
            cancellationToken);

        if (!result.IsFailure) return CreatedAtAction(nameof(PlaceOrder), new { id = result.Value.Id }, result.Value);
        var status = result.Error.Code == "conflict"
            ? StatusCodes.Status409Conflict
            : StatusCodes.Status400BadRequest;
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });

    }

    [HttpGet("{id:guid}/reprint-requests")]
    [Authorize(Policy = Policies.RequireCustomer)]
    public async Task<IActionResult> GetReprintRequests(Guid id, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();
        var result = await sender.Send(new GetReprintRequestsQuery(id, customerId.Value), cancellationToken);
        return result.IsFailure ? NotFound(new { error = result.Error }) : Ok(result.Value);
    }

    [HttpPost("{id:guid}/reprint-request")]
    [Authorize(Policy = Policies.RequireCustomer)]
    [RequestSizeLimit(40 * 1024 * 1024)]
    public async Task<IActionResult> CreateReprintRequest(Guid id, [FromBody] ReprintRequestBody request, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();
        var result = await sender.Send(new CreateReprintRequestCommand(
            id, customerId.Value, request.Reason, request.Description, request.Photos), cancellationToken);
        if (!result.IsFailure) return CreatedAtAction(nameof(GetReprintRequests), new { id }, result.Value);
        var status = result.Error.Code == "not_found" ? StatusCodes.Status404NotFound : StatusCodes.Status409Conflict;
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });
    }
}

public record PlaceOrderRequest(
    Guid QuoteId,
    string Street,
    string Ward,
    string District,
    string City,
    string PostalCode,
    bool AcceptTerms,
    // Doc §6.1 / §6.2 — machine selection context (BR-03/04/05/09)
    string? TechConstraintsJson = null,
    string ModelBindingKind = "không",
    Guid? PinnedModelId = null,
    Guid? ReferenceLineId = null,
    DateOnly? RequestedDeliveryDate = null);

public record DeliveryPreviewRequest(Guid QuoteId, DateOnly? RequestedDeliveryDate = null);

public record CartDeliveryPreviewRequest(IReadOnlyList<Guid>? QuoteIds, DateOnly? RequestedDeliveryDate = null);

public record PlaceCartOrderRequest(
    IReadOnlyList<Guid>? QuoteIds,
    string Street,
    string Ward,
    string District,
    string City,
    string PostalCode,
    bool AcceptTerms,
    DateOnly? RequestedDeliveryDate = null);

public record ReprintRequestBody(string Reason, string Description, IReadOnlyList<string> Photos);

/// <summary>Request body for COD confirmation endpoint.</summary>
public record ConfirmCodReceiptRequest(bool Accepted);

public record CancelOrderRequest(string? Reason);
