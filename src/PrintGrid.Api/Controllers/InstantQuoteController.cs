using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;
using PrintGrid.Api.BackgroundJobs;
using PrintGrid.Api.Models;
using PrintGrid.Infrastructure.Shared.FileStorage;
using PrintGrid.Modules.Admin.Application.Pricing;
using PrintGrid.Modules.Scheduling.Application.Abstractions;
using PrintGrid.Modules.Scheduling.Domain.Enums;
using PrintGrid.Modules.Scheduling.Domain.Repositories;

namespace PrintGrid.Api.Controllers;

/// <summary>
/// Guest instant quote: a visitor drops a file and sees a reference price before signing up.
/// The file is analysed in memory and discarded: nothing is stored, no model or quote is created,
/// and no moderation is needed. The binding price is still the logged-in slicer quote.
/// </summary>
[ApiController]
[Route("api/v1/public/instant-quote")]
[AllowAnonymous]
public sealed class InstantQuoteController(
    ISender sender,
    ISlicingService slicing,
    ILabRepository labs,
    IOptions<ModelUploadOptions> uploadOptions,
    ILogger<InstantQuoteController> logger) : ControllerBase
{
    public const string RateLimitPolicy = "instant-quote";

    /// <summary>Anonymous parsing is bounded more tightly than a customer's upload.</summary>
    private const long _guestMaxFileBytes = 50L * 1024 * 1024;

    /// <summary>At most a few files are parsed at once, whatever the number of visitors.</summary>
    private static readonly SemaphoreSlim _analysisSlots = new(2, 2);

    private static readonly decimal[] _layerHeights = [0.05m, 0.1m, 0.2m, 0.3m];

    [HttpPost]
    [EnableRateLimiting(RateLimitPolicy)]
    [RequestSizeLimit(_guestMaxFileBytes + 1024 * 1024)]
    public async Task<IActionResult> Estimate([FromForm] InstantQuoteRequest request, CancellationToken ct)
    {
        if (request.File is null || request.File.Length == 0)
            return Invalid("Vui lòng chọn file model 3D.");
        var maxBytes = Math.Min(_guestMaxFileBytes, uploadOptions.Value.MaxFileBytes);
        if (request.File.Length > maxBytes)
            return StatusCode(StatusCodes.Status413PayloadTooLarge, Error("file_too_large",
                $"Báo giá nhanh nhận file tối đa {maxBytes / (1024 * 1024)} MiB. Hãy đăng nhập để tải file lớn hơn."));
        var extension = Path.GetExtension(request.File.FileName).ToLowerInvariant();
        if (!ModelFileInspector.IsAllowedExtension(extension))
            return StatusCode(StatusCodes.Status415UnsupportedMediaType, Error("unsupported_format",
                "Định dạng không được hỗ trợ. Chỉ chấp nhận STL, OBJ, 3MF hoặc GLB."));
        if (!_layerHeights.Contains(request.LayerHeightMm))
            return Invalid("Độ cao lớp không hợp lệ.");
        if (request.InfillPercent is < 5 or > 100)
            return Invalid("Mật độ infill phải từ 5% đến 100%.");
        if (request.Quantity is < 1 or > 100)
            return Invalid("Số lượng phải từ 1 đến 100.");

        if (!await _analysisSlots.WaitAsync(TimeSpan.FromSeconds(15), ct))
            return StatusCode(StatusCodes.Status503ServiceUnavailable, Error("busy",
                "Hệ thống đang phân tích nhiều file. Vui lòng thử lại sau ít giây."));
        GeometryAnalysis geometry;
        try
        {
            await using var memory = new MemoryStream();
            await request.File.CopyToAsync(memory, ct);
            memory.Position = 0;
            geometry = await slicing.AnalyzeAsync(memory, extension, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            logger.LogInformation(e, "Instant quote could not parse a {Extension} file", extension);
            geometry = GeometryAnalysis.Failed(e.Message);
        }
        finally
        {
            _analysisSlots.Release();
        }

        if (!geometry.IsValid || geometry.VolumeCm3 <= 0)
            return UnprocessableEntity(Error("invalid_model",
                $"Không đọc được hình học từ file {extension.TrimStart('.').ToUpperInvariant()} này. Hãy kiểm tra file có phải là khối 3D hợp lệ."));

        // Same reference estimate as the uploaded-model analysis: 0.2 mm, 30% PLA; the formula
        // then applies the layer-height multiplier and the chosen infill.
        var baseMinutes = slicing.Estimate(geometry, "PLA", 0.2m, 30, PrintTechnology.Fdm).PrintMinutes;
        var machines = (await labs.GetActiveWithMachinesAsync(ct)).SelectMany(lab => lab.Machines).ToList();
        var fitsNetwork = machines.Count == 0 || machines.Any(machine => AnalyzeModelJob.CanFitInAnyOrientation(
            geometry.WidthMm, geometry.DepthMm, geometry.HeightMm,
            machine.BuildVolume.WidthMm, machine.BuildVolume.DepthMm, machine.BuildVolume.HeightMm));

        var warnings = new List<string>();
        if (!geometry.IsWatertight) warnings.Add("Model không kín (not watertight). Kỹ thuật viên có thể cần sửa file trước khi in.");
        if (!geometry.IsManifold) warnings.Add("Model có cạnh non-manifold. Kỹ thuật viên có thể cần sửa file trước khi in.");
        if (!fitsNetwork) warnings.Add("Kích thước gốc vượt khổ in của các máy trong mạng lưới. Khi đặt in, bạn có thể chọn thu nhỏ theo tỉ lệ (S/M/L).");

        var estimate = await sender.Send(new GetInstantQuoteQuery(geometry.VolumeCm3, baseMinutes,
            request.LayerHeightMm, request.InfillPercent, request.Quantity), ct);

        return Ok(new InstantQuoteResponse(
            request.File.FileName,
            extension.TrimStart('.').ToUpperInvariant(),
            decimal.Round(geometry.WidthMm, 1),
            decimal.Round(geometry.DepthMm, 1),
            decimal.Round(geometry.HeightMm, 1),
            decimal.Round(geometry.VolumeCm3, 2),
            fitsNetwork,
            warnings,
            estimate));
    }

    private static object Error(string code, string message) => new { error = new { code, message } };

    private BadRequestObjectResult Invalid(string message) => BadRequest(Error("validation_error", message));
}

public sealed class InstantQuoteRequest
{
    public IFormFile? File { get; init; }
    public decimal LayerHeightMm { get; init; } = 0.2m;
    public int InfillPercent { get; init; } = 30;
    public int Quantity { get; init; } = 1;
}

public sealed record InstantQuoteResponse(
    string FileName,
    string FileFormat,
    decimal WidthMm,
    decimal DepthMm,
    decimal HeightMm,
    decimal VolumeCm3,
    bool FitsNetwork,
    IReadOnlyList<string> Warnings,
    InstantQuoteDto Estimate);
