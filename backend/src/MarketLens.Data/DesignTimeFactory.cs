using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace MarketLens.Data;

public static class Db
{
    public const string ConnectionEnv = "MARKETLENS_DB";

    /// <summary>The connection string is read only from the environment. Nothing is stored in the repository.</summary>
    public static MarketLensDb Create(string? connectionString = null)
    {
        var cs = connectionString ?? Environment.GetEnvironmentVariable(ConnectionEnv)
            ?? throw new InvalidOperationException($"Set the {ConnectionEnv} environment variable to a Postgres connection string.");
        var options = new DbContextOptionsBuilder<MarketLensDb>().UseNpgsql(cs).Options;
        return new MarketLensDb(options);
    }
}

/// <summary>Used by `dotnet ef` only.</summary>
public sealed class MarketLensDbFactory : IDesignTimeDbContextFactory<MarketLensDb>
{
    public MarketLensDb CreateDbContext(string[] args)
        => Db.Create(Environment.GetEnvironmentVariable(Db.ConnectionEnv) ?? "Host=localhost;Database=marketlens_design");
}
