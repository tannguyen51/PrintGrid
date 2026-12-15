using PrintGrid.Modules.Customer.Domain.Enums;
using PrintGrid.SharedKernel.Common;

namespace PrintGrid.Modules.Customer.Domain.Entities;

/// <summary>
/// A 3D model file owned by a customer in their personal library.
/// Currently metadata-only; the binary file (STL/OBJ/3MF) is future scope (MinIO).
/// </summary>
public class Model : AggregateRoot<Guid>
{
    private readonly List<string> _tags = [];

    public Guid CustomerId { get; private set; }
    public string Name { get; private set; } = string.Empty;
    public string? Description { get; private set; }
    public string FileName { get; private set; } = string.Empty;
    public string FileFormat { get; private set; } = string.Empty;
    public long SizeBytes { get; private set; }

    /// <summary>
    /// Object key of the uploaded binary in MinIO (e.g. "printgrid-models/&lt;customerId&gt;/&lt;modelId&gt;.stl").
    /// Null when the model was registered as metadata-only (no file uploaded yet).
    /// </summary>
    public string? StorageKey { get; private init; }

    /// <summary>SHA-256 of the uploaded bytes — integrity + ownership evidence (BR-IP-001).</summary>
    public string? Sha256 { get; private init; }

    public DateTime CreatedAt { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    // ── Geometry analysis (FR-SCHED-001) ─────────────────────────────
    // Populated asynchronously by the slicing/analysis pipeline after upload.
    public GeometryStatus GeometryStatus { get; private set; } = GeometryStatus.Pending;
    public decimal? BoundingWidthMm { get; private set; }
    public decimal? BoundingDepthMm { get; private set; }
    public decimal? BoundingHeightMm { get; private set; }
    public decimal? VolumeCm3 { get; private set; }
    public int? EstimatedPrintMinutes { get; private set; }
    public decimal? EstimatedMaterialGrams { get; private set; }
    public bool? IsWatertight { get; private set; }
    public bool? IsManifold { get; private set; }
    public bool? IsPrintable { get; private set; }
    public string? GeometryMessage { get; private set; }

    // ── Content moderation ────────────────────────────────────────────
    // Ops reviews the file before it can enter quoting/production. Approval is tied to the
    // SHA-256 of the reviewed bytes, so replacing the file invalidates the approval.
    public ModelReviewStatus ReviewStatus { get; private set; } = ModelReviewStatus.Pending;
    public string? ReviewReason { get; private set; }
    public Guid? ReviewedBy { get; private set; }
    public DateTime? ReviewedAtUtc { get; private set; }
    public string? ReviewedSha256 { get; private set; }

    /// <summary>
    /// Mutable list for EF Core's primitive collection mapping; expose read-only
    /// through code. EF requires a writable collection type (List&lt;T&gt;), not
    /// IReadOnlyCollection.
    /// </summary>
    public List<string> Tags => _tags;

    private Model() { }

    public static Model Create(
        Guid customerId,
        string name,
        string? description,
        string fileName,
        string? fileFormat,
        long sizeBytes,
        IEnumerable<string>? tags,
        string? storageKey = null,
        string? sha256 = null,
        bool emitUploadReceipt = true)
    {
        if (customerId == Guid.Empty) throw new ArgumentException("Customer id is required", nameof(customerId));
        if (string.IsNullOrWhiteSpace(name)) throw new ArgumentException("Name is required", nameof(name));
        if (string.IsNullOrWhiteSpace(fileName)) throw new ArgumentException("File name is required", nameof(fileName));

        var model = new Model
        {
            Id = Guid.NewGuid(),
            CustomerId = customerId,
            Name = name.Trim(),
            Description = description?.Trim(),
            FileName = fileName.Trim(),
            FileFormat = (fileFormat ?? string.Empty).Trim().ToUpperInvariant(),
            SizeBytes = sizeBytes,
            StorageKey = storageKey,
            Sha256 = sha256?.ToLowerInvariant(),
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        if (tags is not null)
        {
            model._tags.AddRange(tags.Select(t => t.Trim()).Where(t => t.Length > 0).Distinct());
        }

        // Electronic handover evidence chain (BR-IP-001/002): every real upload emits
        // the event that drives the customer confirmation email. A copy created from a
        // platform sample is not an upload by the customer, so it opts out.
        if (emitUploadReceipt && storageKey is not null && sha256 is not null)
        {
            if (model.Sha256 != null)
            {
                model.AddDomainEvent(new Events.ModelUploadedEvent(
                    customerId,
                    model.FileName,
                    model.SizeBytes,
                    model.Sha256));
            }

            model.AddDomainEvent(new Events.ModelReviewRequestedEvent(
                model.Id, customerId, model.Name, IsResubmission: false));
        }

        return model;
    }

    public void UpdateDetails(
        string name,
        string? description,
        string fileName,
        string? fileFormat,
        long sizeBytes,
        IEnumerable<string>? tags)
    {
        var normalizedFormat = (fileFormat ?? string.Empty).Trim().ToUpperInvariant();
        // Only a change in file identity (name/format/size of a stored blob) invalidates the
        // review. Requirement changes also require a new review; renaming and tags do not.
        var requirementsChanged = !string.Equals(Description, description?.Trim(), StringComparison.Ordinal);
        var fileIdentityChanged = StorageKey is not null &&
            (!string.Equals(FileName, fileName.Trim(), StringComparison.Ordinal) ||
             !string.Equals(FileFormat, normalizedFormat, StringComparison.Ordinal) ||
             SizeBytes != sizeBytes);

        Name = name.Trim();
        Description = description?.Trim();
        FileName = fileName.Trim();
        FileFormat = normalizedFormat;
        SizeBytes = sizeBytes;
        UpdatedAt = DateTime.UtcNow;

        _tags.Clear();
        if (tags is not null)
        {
            _tags.AddRange(tags.Select(t => t.Trim()).Where(t => t.Length > 0).Distinct());
        }

        if (fileIdentityChanged || requirementsChanged)
        {
            // Only re-announce a model Ops had already decided on; a pending one is still queued.
            var wasDecided = ReviewStatus != ModelReviewStatus.Pending;
            ResetReview();
            if (wasDecided)
                AddDomainEvent(new Events.ModelReviewRequestedEvent(Id, CustomerId, Name, IsResubmission: true));
        }
    }

    /// <summary>Ops approved the model for quoting/production.</summary>
    public void Approve(Guid? reviewerId, DateTime atUtc, string? note = null)
    {
        ReviewStatus = ModelReviewStatus.Approved;
        ReviewReason = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        ReviewedBy = reviewerId;
        ReviewedAtUtc = atUtc;
        ReviewedSha256 = Sha256;
        UpdatedAt = DateTime.UtcNow;

        // A platform sample is approved by the system, not reviewed for a waiting customer.
        if (reviewerId is not null)
            AddDomainEvent(new Events.ModelReviewedEvent(Id, CustomerId, Name, Approved: true, ReviewReason));
    }

    /// <summary>Ops rejected the model; a written reason is mandatory.</summary>
    public void Reject(Guid reviewerId, DateTime atUtc, string reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new ArgumentException("A rejection reason is required", nameof(reason));

        ReviewStatus = ModelReviewStatus.Rejected;
        ReviewReason = reason.Trim();
        ReviewedBy = reviewerId;
        ReviewedAtUtc = atUtc;
        ReviewedSha256 = null;
        UpdatedAt = DateTime.UtcNow;
        AddDomainEvent(new Events.ModelReviewedEvent(Id, CustomerId, Name, Approved: false, ReviewReason));
    }

    /// <summary>Puts the model back into the queue (new file bytes, or an explicit reset).</summary>
    private void ResetReview()
    {
        ReviewStatus = ModelReviewStatus.Pending;
        ReviewReason = null;
        ReviewedBy = null;
        ReviewedAtUtc = null;
        ReviewedSha256 = null;
    }

    /// <summary>
    /// Records the result of the async geometry analysis run after upload.
    /// </summary>
    public void ApplyGeometry(
        decimal boundingWidthMm,
        decimal boundingDepthMm,
        decimal boundingHeightMm,
        decimal volumeCm3,
        int estimatedPrintMinutes,
        decimal estimatedMaterialGrams,
        bool isWatertight,
        bool isManifold,
        bool isPrintable,
        string? message = null)
    {
        BoundingWidthMm = boundingWidthMm;
        BoundingDepthMm = boundingDepthMm;
        BoundingHeightMm = boundingHeightMm;
        VolumeCm3 = volumeCm3;
        EstimatedPrintMinutes = estimatedPrintMinutes;
        EstimatedMaterialGrams = estimatedMaterialGrams;
        IsWatertight = isWatertight;
        IsManifold = isManifold;
        IsPrintable = isPrintable;
        GeometryStatus = GeometryStatus.Ready;
        GeometryMessage = message;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Marks analysis as failed so the customer can see the reason (e.g. geometry
    /// issues on the mesh or an unsupported format).
    /// </summary>
    public void MarkGeometryFailed(string reason)
    {
        GeometryStatus = GeometryStatus.Failed;
        IsPrintable = false;
        GeometryMessage = reason;
        UpdatedAt = DateTime.UtcNow;
    }
}
