using Microsoft.EntityFrameworkCore;

namespace MarketLens.Data;

public enum DailyStatus { Provisional = 0, Final = 1 }

/// <summary>Official daily record. One row per instrument, date and source, so sources never overwrite each other.</summary>
public class DailyBarRow
{
    public long Id { get; set; }
    public string Instrument { get; set; } = "";
    public DateOnly TradingDate { get; set; }
    public decimal Open { get; set; }
    public decimal High { get; set; }
    public decimal Low { get; set; }
    public decimal Close { get; set; }
    /// <summary>e.g. NSE_IND_CLOSE. Where the numbers came from.</summary>
    public string Source { get; set; } = "";
    public DailyStatus Status { get; set; }
    public DateTime FetchedAtUtc { get; set; }
}

/// <summary>One-minute candle. StartUtc is an absolute instant (timestamptz). Display in IST only at the edge.</summary>
public class Candle1mRow
{
    public long Id { get; set; }
    public string Instrument { get; set; } = "";
    public DateTime StartUtc { get; set; }
    public decimal Open { get; set; }
    public decimal High { get; set; }
    public decimal Low { get; set; }
    public decimal Close { get; set; }
    /// <summary>Null for archive years that carry no volume (everything before 2026).</summary>
    public long? Volume { get; set; }
    public string Source { get; set; } = "";
}

/// <summary>Provenance of every imported file, so the same archive is never loaded twice by accident.</summary>
/// <summary>A close typed in by hand (for example a Sensex close from the BSE site). Never overrides an official record.</summary>
public class ManualCloseRow
{
    public long Id { get; set; }
    public string Instrument { get; set; } = "";
    public DateOnly TradingDate { get; set; }
    public decimal Close { get; set; }
    public string Note { get; set; } = "";
    public DateTime EnteredAtUtc { get; set; }
}

/// <summary>What the morning job produced, kept as a record of what you were shown. Append-only; the newest row wins.</summary>
public class PrepSnapshotRow
{
    public long Id { get; set; }
    public string Instrument { get; set; } = "";
    public DateOnly PrepDate { get; set; }
    public string PayloadJson { get; set; } = "";
    public bool Provisional { get; set; }
    public DateTime CreatedUtc { get; set; }
}

public class ImportedFileRow
{
    public long Id { get; set; }
    public string Name { get; set; } = "";
    public string Sha256 { get; set; } = "";
    public string Source { get; set; } = "";
    public int RowsRead { get; set; }
    public int RowsAccepted { get; set; }
    public int RowsRejected { get; set; }
    public DateTime ImportedAtUtc { get; set; }
}

public class MarketLensDb(DbContextOptions<MarketLensDb> options) : DbContext(options)
{
    public DbSet<DailyBarRow> DailyBars => Set<DailyBarRow>();
    public DbSet<Candle1mRow> Candles1m => Set<Candle1mRow>();
    public DbSet<ImportedFileRow> ImportedFiles => Set<ImportedFileRow>();
    public DbSet<ManualCloseRow> ManualCloses => Set<ManualCloseRow>();
    public DbSet<PrepSnapshotRow> PrepSnapshots => Set<PrepSnapshotRow>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<DailyBarRow>(e =>
        {
            e.ToTable("daily_bar");
            e.HasIndex(x => new { x.Instrument, x.TradingDate, x.Source }).IsUnique();
            e.Property(x => x.Instrument).HasMaxLength(32);
            e.Property(x => x.Source).HasMaxLength(48);
            e.Property(x => x.Open).HasPrecision(14, 2);
            e.Property(x => x.High).HasPrecision(14, 2);
            e.Property(x => x.Low).HasPrecision(14, 2);
            e.Property(x => x.Close).HasPrecision(14, 2);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(12);
            e.ToTable(t => t.HasCheckConstraint("ck_daily_ohlc", "\"Low\" <= \"High\" AND \"Close\" BETWEEN \"Low\" AND \"High\" AND \"Open\" BETWEEN \"Low\" AND \"High\" AND \"Low\" > 0"));
        });

        b.Entity<Candle1mRow>(e =>
        {
            e.ToTable("candle_1m");
            e.HasIndex(x => new { x.Instrument, x.StartUtc, x.Source }).IsUnique();
            e.Property(x => x.Instrument).HasMaxLength(32);
            e.Property(x => x.Source).HasMaxLength(48);
            e.Property(x => x.StartUtc).HasColumnType("timestamp with time zone");
            e.Property(x => x.Open).HasPrecision(14, 2);
            e.Property(x => x.High).HasPrecision(14, 2);
            e.Property(x => x.Low).HasPrecision(14, 2);
            e.Property(x => x.Close).HasPrecision(14, 2);
            e.ToTable(t => t.HasCheckConstraint("ck_candle_ohlc", "\"Low\" <= \"High\" AND \"Open\" BETWEEN \"Low\" AND \"High\" AND \"Close\" BETWEEN \"Low\" AND \"High\" AND \"Low\" > 0"));
        });

        b.Entity<ManualCloseRow>(e =>
        {
            e.ToTable("manual_close");
            e.HasIndex(x => new { x.Instrument, x.TradingDate }).IsUnique();
            e.Property(x => x.Instrument).HasMaxLength(32);
            e.Property(x => x.Close).HasPrecision(14, 2);
            e.Property(x => x.Note).HasMaxLength(300);
            e.ToTable(t => t.HasCheckConstraint("ck_manual_close", "\"Close\" > 0"));
        });

        b.Entity<PrepSnapshotRow>(e =>
        {
            e.ToTable("prep_snapshot");
            e.HasIndex(x => new { x.Instrument, x.PrepDate, x.CreatedUtc });
            e.Property(x => x.Instrument).HasMaxLength(32);
            e.Property(x => x.PayloadJson).HasColumnType("jsonb");
        });

        b.Entity<ImportedFileRow>(e =>
        {
            e.ToTable("imported_file");
            e.HasIndex(x => new { x.Source, x.Sha256 }).IsUnique();
            e.Property(x => x.Name).HasMaxLength(260);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.Source).HasMaxLength(48);
        });
    }
}
