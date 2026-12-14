namespace PrintGrid.SharedKernel.ValueObjects;

/// <summary>Classification only. Stock, prices and approved profiles always use the full material code.</summary>
public static class MaterialFamilies
{
    public static string FromCode(string code)
    {
        var normalized = code.Trim().ToUpperInvariant();
        var separator = normalized.IndexOfAny(['-', '_']);
        return separator > 0 ? normalized[..separator] : normalized;
    }
}
