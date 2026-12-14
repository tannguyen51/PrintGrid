using System.Text.Json;
using FluentValidation;
using MediatR;
using PrintGrid.Modules.Admin.Domain.Entities;
using PrintGrid.Modules.Admin.Domain.Repositories;

namespace PrintGrid.Modules.Admin.Application.Configuration;

public sealed record GetSharedCatalogQuery(string? CatalogType, bool IncludeDeprecated) : IRequest<IReadOnlyList<SharedCatalogItemDto>>;
public sealed record SaveSharedCatalogItemCommand(
    string CatalogType, string Code, string Name, string? Description, decimal? UnitRate,
    bool IsPremium, JsonElement Properties, bool IsDeprecated, Guid ActorId)
    : IRequest<MutationResult<SharedCatalogItemDto>>;
public sealed record DeleteSharedCatalogItemCommand(string CatalogType, string Code)
    : IRequest<MutationResult<bool>>;

public sealed class SaveSharedCatalogItemValidator : AbstractValidator<SaveSharedCatalogItemCommand>
{
    public SaveSharedCatalogItemValidator()
    {
        RuleFor(x => x.CatalogType).Must(x => SharedCatalogTypes.All.Contains(x)).WithMessage("Loại danh mục không hợp lệ.");
        RuleFor(x => x.Code).NotEmpty().MaximumLength(32).Matches("^[A-Za-z0-9_-]+$");
        RuleFor(x => x.Name).NotEmpty().MaximumLength(120);
        RuleFor(x => x.Description).MaximumLength(1000);
        RuleFor(x => x.UnitRate).GreaterThanOrEqualTo(0).When(x => x.UnitRate.HasValue);
        RuleFor(x => x.ActorId).NotEmpty();
        RuleFor(x => x.Properties).Custom((properties, context) =>
        {
            if (properties.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return;
            if (properties.ValueKind != JsonValueKind.Object)
            {
                context.AddFailure("Thuộc tính danh mục phải là một đối tượng JSON.");
                return;
            }
            if (!context.InstanceToValidate.CatalogType.Equals(SharedCatalogTypes.Material, StringComparison.OrdinalIgnoreCase)) return;
            foreach (var key in new[] { "familyCode", "variant", "brand" })
            {
                if (!properties.TryGetProperty(key, out var value)) continue;
                if (value.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(value.GetString())
                    || value.GetString()!.Length > (key == "familyCode" ? 32 : 120))
                    context.AddFailure($"Thuộc tính {key} của vật liệu không hợp lệ.");
                else if (key == "familyCode" && !System.Text.RegularExpressions.Regex.IsMatch(value.GetString()!, "^[A-Za-z0-9_-]+$"))
                    context.AddFailure("Mã nhóm nhựa chỉ dùng chữ, số, gạch ngang hoặc gạch dưới.");
            }
            if (properties.TryGetProperty("availableColorCodes", out var availableColors))
            {
                if (availableColors.ValueKind != JsonValueKind.Array || availableColors.GetArrayLength() is < 1 or > 64)
                    context.AddFailure("Vật liệu cần có từ 1 đến 64 màu được chọn.");
                else
                {
                    var codes = new HashSet<string>(StringComparer.Ordinal);
                    foreach (var color in availableColors.EnumerateArray())
                    {
                        var code = color.ValueKind == JsonValueKind.String ? color.GetString() : null;
                        if (code is null || !System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Z0-9_-]{1,32}$")
                            || !codes.Add(code))
                            context.AddFailure("Mã màu của vật liệu phải hợp lệ và không trùng nhau.");
                    }
                }
            }
            if (properties.TryGetProperty("colorPricePerKg", out var colorPrices))
            {
                if (colorPrices.ValueKind != JsonValueKind.Object)
                    context.AddFailure("Bảng giá theo màu phải là một đối tượng JSON.");
                else foreach (var color in colorPrices.EnumerateObject())
                {
                    if (!System.Text.RegularExpressions.Regex.IsMatch(color.Name, "^[A-Z0-9_-]{1,32}$")
                        || color.Value.ValueKind != JsonValueKind.Number
                        || !color.Value.TryGetDecimal(out var rate) || rate <= 0)
                        context.AddFailure($"Giá màu {color.Name} phải là số đồng/kg lớn hơn 0.");
                }
            }
        });
    }
}

public sealed class SharedCatalogHandlers(IAdminConfigurationRepository repository) :
    IRequestHandler<GetSharedCatalogQuery, IReadOnlyList<SharedCatalogItemDto>>,
    IRequestHandler<SaveSharedCatalogItemCommand, MutationResult<SharedCatalogItemDto>>,
    IRequestHandler<DeleteSharedCatalogItemCommand, MutationResult<bool>>
{
    public async Task<IReadOnlyList<SharedCatalogItemDto>> Handle(GetSharedCatalogQuery request, CancellationToken cancellationToken)
    {
        var type = string.IsNullOrWhiteSpace(request.CatalogType) ? null : CanonicalType(request.CatalogType);
        return (await repository.GetCatalogAsync(type, request.IncludeDeprecated, cancellationToken)).Select(Map).ToList();
    }

    public async Task<MutationResult<SharedCatalogItemDto>> Handle(SaveSharedCatalogItemCommand request, CancellationToken cancellationToken)
    {
        var type = CanonicalType(request.CatalogType);
        var code = request.Code.Trim().ToUpperInvariant();
        var previous = await repository.GetCurrentCatalogItemAsync(type, code, cancellationToken);
        var entity = SharedCatalogItem.Create(type, code, (previous?.Revision ?? 0) + 1,
            request.Name, request.Description, request.UnitRate, request.IsPremium,
            request.Properties.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null ? "{}" : request.Properties.GetRawText(),
            request.IsDeprecated, request.ActorId);
        await repository.AddCatalogRevisionAsync(entity, previous, cancellationToken);
        return MutationResult<SharedCatalogItemDto>.Success(Map(entity));
    }

    public async Task<MutationResult<bool>> Handle(DeleteSharedCatalogItemCommand request, CancellationToken cancellationToken)
    {
        var type = CanonicalType(request.CatalogType);
        var code = request.Code.Trim().ToUpperInvariant();
        var item = await repository.GetCurrentCatalogItemAsync(type, code, cancellationToken);
        if (item is null) return MutationResult<bool>.Failure("catalog_item_not_found", "Không tìm thấy mục danh mục.");
        if (item.Revision > 1 || await repository.IsCatalogItemInUseAsync(type, code, cancellationToken))
            return MutationResult<bool>.Failure("catalog_item_in_use", "Mục đã được sử dụng hoặc có lịch sử; hãy ngừng sử dụng thay vì xóa.");
        await repository.DeleteCatalogItemAsync(item, cancellationToken);
        return MutationResult<bool>.Success(true);
    }

    private static string CanonicalType(string value) => SharedCatalogTypes.All.First(x => x.Equals(value.Trim(), StringComparison.OrdinalIgnoreCase));
    private static SharedCatalogItemDto Map(SharedCatalogItem x) => new(
        x.Id, x.CatalogType, x.Code, x.Revision, x.Name, x.Description, x.UnitRate,
        x.IsPremium, JsonDocument.Parse(x.PropertiesJson).RootElement.Clone(), x.IsDeprecated, x.CreatedAtUtc);
}
