using Hangfire;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System.Collections.Concurrent;
using PrintGrid.Api.Authorization;
using PrintGrid.Api.BackgroundJobs;
using PrintGrid.Api.Models;
using PrintGrid.Infrastructure.Shared.FileStorage;
using PrintGrid.Modules.Customer.Application.Models;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.Modules.Admin.Application.AuditLogs;

namespace PrintGrid.Api.Controllers;

[ApiController]
[Route("api/v1/models")]
[Authorize(Policy = Policies.RequireCustomer)]
public class ModelsController(
    ISender sender,
    IFileStorage files,
    IOptions<MinioOptions> minio,
    IOptions<ModelUploadOptions> uploadOptions,
    IAuditLogWriter audit,
    IModelRepository models,
    ILogger<ModelsController>? logger)
    : ControllerBase
{
    private readonly MinioOptions _minio = minio.Value;
    private readonly ModelUploadOptions _uploadOptions = uploadOptions.Value;
    private static readonly ConcurrentDictionary<Guid, SemaphoreSlim> _uploadLocks = new();

    [HttpGet("quota")]
    public async Task<IActionResult> GetQuota(CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();
        var result = await GetQuotaAsync(customerId.Value, cancellationToken);
        return Ok(result);
    }

    [HttpGet]
    public async Task<IActionResult> GetModels([FromQuery] string? search, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new GetModelsQuery(customerId.Value, search), cancellationToken);
        return result.IsFailure ? BadRequest(result.Error) : Ok(result.Value);
    }

    [HttpGet("{modelId:guid}")]
    public async Task<IActionResult> GetModel(Guid modelId, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new GetModelQuery(customerId.Value, modelId), cancellationToken);
        return result.IsFailure
            ? NotFound(new { error = new { code = result.Error.Code, message = result.Error.Message } })
            : Ok(result.Value);
    }

    /// <summary>
    /// Streams the stored model file so the browser can preview it in the 3D viewer.
    /// Ownership comes from GetModelQuery — a model you do not own is a 404, never a 403
    /// (which would confirm the model exists).
    /// </summary>
    [HttpGet("{modelId:guid}/file")]
    public async Task<IActionResult> DownloadModelFile(Guid modelId, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(new GetModelQuery(customerId.Value, modelId), cancellationToken);
        if (result.IsFailure)
            return NotFound(new { error = new { code = result.Error.Code, message = result.Error.Message } });

        // The storage key is deliberately not part of ModelDto; load it from the entity.
        var model = await models.GetByIdForCustomerAsync(customerId.Value, modelId, cancellationToken);
        var storageKey = model?.StorageKey;
        if (string.IsNullOrWhiteSpace(storageKey))
            return NotFound(new { error = new { code = "file_not_stored", message = "Model này chưa có file lưu trữ." } });

        // StorageKey is "{bucket}/{objectName}" (see Upload) — same split as AnalyzeModelJob.
        var separator = storageKey.IndexOf('/');
        if (separator <= 0 || separator == storageKey.Length - 1)
            return NotFound(new { error = new { code = "file_not_stored", message = "Đường dẫn file lưu trữ không hợp lệ." } });

        var stream = await files.DownloadAsync(
            storageKey[..separator], storageKey[(separator + 1)..], cancellationToken);

        await audit.WriteAsync(new AuditLogWriteRequest(
            customerId,
            User.FindFirst(System.Security.Claims.ClaimTypes.Email)?.Value ?? customerId.Value.ToString(),
            "Customer",
            AuditActionClasses.ModelAccess,
            "model.file_downloaded",
            "Model",
            modelId.ToString(),
            NewValues: new { result.Value.FileName, HasFile = true },
            IpAddress: HttpContext.Connection.RemoteIpAddress?.ToString(),
            TraceId: HttpContext.TraceIdentifier,
            RequirementCodes: ["FR-ADMIN-004", "UC-025", "BR-ACCESS-002", "BR-CONFIG-004"]), cancellationToken);

        return File(stream, ContentTypeFor(Path.GetExtension(storageKey)), enableRangeProcessing: true);
    }

    [HttpGet("{modelId:guid}/colors")]
    public async Task<IActionResult> GetModelColors(Guid modelId, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var model = await models.GetByIdForCustomerAsync(customerId.Value, modelId, cancellationToken);
        if (model is null)
            return NotFound(new { error = new { code = "not_found", message = $"Model with id '{modelId}' was not found" } });

        var format = (model.FileFormat ?? string.Empty).TrimStart('.').ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(model.StorageKey))
        {
            return Ok(new ModelColorsResponse(model.Id, format, false, 0, []));
        }

        var separator = model.StorageKey.IndexOf('/');
        if (separator <= 0 || separator == model.StorageKey.Length - 1)
        {
            return Ok(new ModelColorsResponse(model.Id, format, false, 0, []));
        }

        try
        {
            await using var source = await files.DownloadAsync(
                model.StorageKey[..separator], model.StorageKey[(separator + 1)..], cancellationToken);
            using var buffer = new MemoryStream();
            var chunk = new byte[65536];
            int read;
            while ((read = await source.ReadAsync(chunk, cancellationToken)) > 0)
            {
                if (buffer.Length + read > _uploadOptions.MaxFileBytes)
                    throw new InvalidDataException("File vượt giới hạn kích thước cho phép.");
                buffer.Write(chunk, 0, read);
            }
            buffer.Position = 0;

            var regions = PrintGrid.Infrastructure.Shared.Slicing.QuoteMesh.ReadColorRegions(buffer, format);
            var supportsMultiColor = format == "3MF";
            return Ok(new ModelColorsResponse(model.Id, format, supportsMultiColor, regions.Count, regions));
        }
        catch (InvalidDataException ex)
        {
            return Ok(new ModelColorsResponse(model.Id, format, format == "3MF", 0, [], ex.Message));
        }
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateModelRequest request, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(
            new CreateModelCommand(
                customerId.Value,
                request.Name,
                request.Description,
                request.FileName,
                request.FileFormat,
                request.SizeBytes,
                request.Tags),
            cancellationToken);

        if (result.IsFailure)
            return BadRequest(new { error = new { code = result.Error.Code, message = result.Error.Message } });

        // Kick off async geometry analysis + estimate (FR-SCHED-001/002); the model stays
        // "Pending" until the job records the result the customer sees in the library.
        BackgroundJob.Enqueue<AnalyzeModelJob>(job => job.ExecuteAsync(result.Value.Id, CancellationToken.None));

        return CreatedAtAction(nameof(GetModel), new { modelId = result.Value.Id }, result.Value);
    }

    [HttpPut("{modelId:guid}")]
    public async Task<IActionResult> Update(Guid modelId, [FromBody] UpdateModelRequest request, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var result = await sender.Send(
            new UpdateModelCommand(
                customerId.Value,
                modelId,
                request.Name,
                request.Description,
                request.FileName,
                request.FileFormat,
                request.SizeBytes,
                request.Tags),
            cancellationToken);

        if (!result.IsFailure) return Ok(result.Value);
        var status = result.Error.Code == "not_found"
            ? StatusCodes.Status404NotFound
            : StatusCodes.Status400BadRequest;
        return StatusCode(status, new { error = new { code = result.Error.Code, message = result.Error.Message } });

    }

    [HttpDelete("{modelId:guid}")]
    public async Task<IActionResult> Delete(Guid modelId, CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();

        var existing = await sender.Send(new GetModelQuery(customerId.Value, modelId), cancellationToken);
        if (existing.IsFailure)
            return NotFound(new { error = new { code = existing.Error.Code, message = existing.Error.Message } });

        var result = await sender.Send(new DeleteModelCommand(customerId.Value, modelId), cancellationToken);
        if (result.IsFailure)
            return NotFound(new { error = new { code = result.Error.Code, message = result.Error.Message } });

        var stored = await models.GetByIdForCustomerAsync(customerId.Value, modelId, cancellationToken);
        if (stored?.StorageKey is not { } storageKey) return NoContent();
        var separator = storageKey.IndexOf('/');
        if (separator > 0 && separator < storageKey.Length - 1)
        {
            await files.DeleteAsync(
                storageKey[..separator],
                storageKey[(separator + 1)..],
                cancellationToken);
        }

        return NoContent();
    }

    [HttpPost("upload")]
    // Match nginx's request ceiling (120m), above the real per-file limit:
    // if Kestrel rejects the body while reading the multipart form, model binding fails first
    // and the caller gets a raw 400 instead of this endpoint's `file_too_large` message.
    [RequestSizeLimit(120 * 1024 * 1024)]
    public async Task<IActionResult> Upload(
        [FromForm] UploadModelRequest request,
        CancellationToken cancellationToken)
    {
        var customerId = User.GetCustomerId();
        if (customerId is null) return Forbid();
        if (string.IsNullOrWhiteSpace(request.Description) || request.Description.Trim().Length > 2000)
            return BadRequest(new { error = new { code = "validation_error", message = "Vui lòng điền phiếu yêu cầu, tối đa 2000 ký tự." } });
        if (request.File is null || request.File.Length == 0)
            return BadRequest(new { error = new { code = "validation_error", message = "File is required" } });

        if (request.File.Length > _uploadOptions.MaxFileBytes)
        {
            return StatusCode(StatusCodes.Status413PayloadTooLarge, new
            {
                error = new { code = "file_too_large", message = $"Kích thước file vượt giới hạn {_uploadOptions.MaxFileBytes / (1024m * 1024):0.##} MiB.", maxBytes = _uploadOptions.MaxFileBytes }
            });
        }

        var ext = Path.GetExtension(request.File.FileName).ToLowerInvariant();
        if (!ModelFileInspector.IsAllowedExtension(ext))
        {
            return StatusCode(StatusCodes.Status415UnsupportedMediaType, new
            {
                error = new { code = "unsupported_format", message = "Định dạng không được hỗ trợ. Chỉ chấp nhận STL, OBJ, 3MF hoặc GLB." }
            });
        }

        var uploadLock = _uploadLocks.GetOrAdd(customerId.Value, _ => new SemaphoreSlim(1, 1));
        await uploadLock.WaitAsync(cancellationToken);
        try
        {
            var quota = await GetQuotaAsync(customerId.Value, cancellationToken);
            if (quota.UsedModels >= quota.MaxModels || quota.UsedBytes + request.File.Length > quota.MaxBytes)
            {
                return Conflict(new
                {
                    error = new
                    {
                        code = "quota_exceeded",
                        message = "Đã đạt giới hạn lưu trữ. Hãy xóa model không còn sử dụng rồi thử lại.",
                        details = quota
                    }
                });
            }

            // MinIO can stop at the declared length without reading EOF, which leaves
            // a CryptoStream hash unfinished. Hash the complete bounded buffer first.
            await using var stream = request.File.OpenReadStream();
            var randomId = Guid.NewGuid();
            var objectName = $"{customerId}/{randomId}{ext}";
            await using var memory = new MemoryStream();
            await stream.CopyToAsync(memory, cancellationToken);
            memory.Position = 0;
            var sha256 = Convert.ToHexString(await System.Security.Cryptography.SHA256.HashDataAsync(
                memory, cancellationToken)).ToLowerInvariant();
            memory.Position = 0;

            // Write to MinIO object storage.
            try
            {
                await files.UploadAsync(
                    _minio.ModelBucket,
                    objectName,
                    memory,
                    ContentTypeFor(ext),
                    cancellationToken,
                    request.File.Length);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger?.LogError(ex, "Minio upload failed for customer {CustomerId}, file {FileName}", customerId, request.File.FileName);
                return StatusCode(500, new { error = new { code = "storage_error", message = "Lưu trữ file thất bại — vui lòng thử lại sau hoặc liên hệ hỗ trợ." } });
            }

            try
            {
                var result = await sender.Send(
                    new UploadModelCommand(
                        customerId.Value,
                        request.Name,
                        request.Description,
                        request.File.FileName,
                        ext.TrimStart('.'),
                        request.File.Length,
                        request.Tags,
                        $"{_minio.ModelBucket}/{objectName}",
                        sha256),
                    cancellationToken);

                if (result.IsFailure)
                {
                    await files.DeleteAsync(_minio.ModelBucket, objectName, cancellationToken);
                    return BadRequest(new { error = new { code = result.Error.Code, message = result.Error.Message } });
                }

                BackgroundJob.Enqueue<AnalyzeModelJob>(job => job.ExecuteAsync(result.Value.Id, CancellationToken.None));
                return CreatedAtAction(nameof(GetModel), new { modelId = result.Value.Id }, result.Value);
            }
            catch
            {
                await files.DeleteAsync(_minio.ModelBucket, objectName, CancellationToken.None);
                throw;
            }
        }
        finally
        {
            uploadLock.Release();
        }
    }

    private async Task<ModelQuotaDto> GetQuotaAsync(Guid customerId, CancellationToken cancellationToken)
    {
        var result = await sender.Send(new GetModelQuotaQuery(
            customerId,
            _uploadOptions.MaxModelsPerCustomer,
            _uploadOptions.MaxStorageBytesPerCustomer), cancellationToken);
        return result.Value;
    }

    private static string ContentTypeFor(string extension) => extension.ToLowerInvariant() switch
    {
        ".stl" => "model/stl",
        ".obj" => "model/obj",
        ".3mf" => "model/3mf",
        ".glb" => "model/gltf-binary",
        _ => "application/octet-stream"
    };
}

public record CreateModelRequest(
    string Name,
    string? Description,
    string FileName,
    string FileFormat,
    long SizeBytes,
    IReadOnlyList<string>? Tags);

public record UpdateModelRequest(
    string Name,
    string? Description,
    string FileName,
    string FileFormat,
    long SizeBytes,
    IReadOnlyList<string>? Tags);

public record UploadModelRequest(
    string Name,
    string? Description,
    IFormFile? File,
    IReadOnlyList<string>? Tags);

public record ModelColorsResponse(
    Guid ModelId,
    string FileFormat,
    bool SupportsMultiColor,
    int ColorCount,
    IReadOnlyList<PrintGrid.Infrastructure.Shared.Slicing.QuoteMesh.ModelColorRegion> Regions,
    string? ParseWarning = null);
