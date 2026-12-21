using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MarketLens.Data.Migrations
{
    /// <inheritdoc />
    public partial class InitialSchema : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "candle_1m",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Instrument = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    StartUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Open = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    High = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Low = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Close = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Volume = table.Column<long>(type: "bigint", nullable: true),
                    Source = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_candle_1m", x => x.Id);
                    table.CheckConstraint("ck_candle_ohlc", "\"Low\" <= \"High\" AND \"Open\" BETWEEN \"Low\" AND \"High\" AND \"Close\" BETWEEN \"Low\" AND \"High\" AND \"Low\" > 0");
                });

            migrationBuilder.CreateTable(
                name: "daily_bar",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Instrument = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    TradingDate = table.Column<DateOnly>(type: "date", nullable: false),
                    Open = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    High = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Low = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Close = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Source = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                    Status = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    FetchedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_daily_bar", x => x.Id);
                    table.CheckConstraint("ck_daily_ohlc", "\"Low\" <= \"High\" AND \"Close\" BETWEEN \"Low\" AND \"High\" AND \"Open\" BETWEEN \"Low\" AND \"High\" AND \"Low\" > 0");
                });

            migrationBuilder.CreateTable(
                name: "imported_file",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "character varying(260)", maxLength: 260, nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Source = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                    RowsRead = table.Column<int>(type: "integer", nullable: false),
                    RowsAccepted = table.Column<int>(type: "integer", nullable: false),
                    RowsRejected = table.Column<int>(type: "integer", nullable: false),
                    ImportedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_imported_file", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "manual_close",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Instrument = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    TradingDate = table.Column<DateOnly>(type: "date", nullable: false),
                    Close = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    EnteredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_manual_close", x => x.Id);
                    table.CheckConstraint("ck_manual_close", "\"Close\" > 0");
                });

            migrationBuilder.CreateTable(
                name: "prep_snapshot",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Instrument = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    PrepDate = table.Column<DateOnly>(type: "date", nullable: false),
                    PayloadJson = table.Column<string>(type: "jsonb", nullable: false),
                    Provisional = table.Column<bool>(type: "boolean", nullable: false),
                    CreatedUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_prep_snapshot", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_candle_1m_Instrument_StartUtc_Source",
                table: "candle_1m",
                columns: new[] { "Instrument", "StartUtc", "Source" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_daily_bar_Instrument_TradingDate_Source",
                table: "daily_bar",
                columns: new[] { "Instrument", "TradingDate", "Source" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_imported_file_Source_Sha256",
                table: "imported_file",
                columns: new[] { "Source", "Sha256" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_manual_close_Instrument_TradingDate",
                table: "manual_close",
                columns: new[] { "Instrument", "TradingDate" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_prep_snapshot_Instrument_PrepDate_CreatedUtc",
                table: "prep_snapshot",
                columns: new[] { "Instrument", "PrepDate", "CreatedUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "candle_1m");

            migrationBuilder.DropTable(
                name: "daily_bar");

            migrationBuilder.DropTable(
                name: "imported_file");

            migrationBuilder.DropTable(
                name: "manual_close");

            migrationBuilder.DropTable(
                name: "prep_snapshot");
        }
    }
}
