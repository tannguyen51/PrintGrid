using Hangfire;
using Hangfire.PostgreSql;
using Serilog;
using PrintGrid.Api.Payments;
using PrintGrid.Api.BackgroundJobs;
using PrintGrid.Api.Bootstrap;
using PrintGrid.Api.Composition;
using PrintGrid.Api.Extensions;
using PrintGrid.Api.Hubs;
using PrintGrid.Api.Middleware;
using PrintGrid.Infrastructure.Shared;
using PrintGrid.Infrastructure.Shared.Persistence;
using PrintGrid.Modules.Scheduling.Application.Services;
using Microsoft.EntityFrameworkCore;
using PrintGrid.Infrastructure.Shared.FileStorage;

var builder = WebApplication.CreateBuilder(args);
builder.Services.Configure<SePayOptions>(builder.Configuration.GetSection(SePayOptions.SectionName));

// Machine-local paths/profiles are optional and never loaded in production.
if (builder.Environment.IsDevelopment())
{
    builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: true)
        .AddEnvironmentVariables();
    if (args.Length > 0) builder.Configuration.AddCommandLine(args);
}

builder.Host.UseSerilog((context, config) => config
    .ReadFrom.Configuration(context.Configuration)
    .Enrich.FromLogContext()
    .Enrich.WithProperty("Application", "PrintGrid"));

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")!;
var redisConnection = builder.Configuration.GetConnectionString("Redis")!;

builder.Services.AddControllers();
builder.Services.AddApiDocumentation();
builder.Services.AddApiSecurity(builder.Configuration);
builder.Services.AddSignalR();
// Guest instant quote parses uploaded files anonymously: cap requests per client address.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = (context, ct) => new ValueTask(context.HttpContext.Response.WriteAsJsonAsync(
        new { error = new { code = "too_many_requests", message = "Bạn đã báo giá nhanh quá nhiều lần. Vui lòng thử lại sau 1 phút hoặc đăng nhập." } }, ct));
    options.AddPolicy(PrintGrid.Api.Controllers.InstantQuoteController.RateLimitPolicy, context =>
        System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
});
builder.Services.Configure<ModelUploadOptions>(builder.Configuration.GetSection(ModelUploadOptions.SectionName));

builder.Services.AddCors(options => options.AddPolicy("PrintGridSpa", policy => policy
    .WithOrigins(builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [])
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()));

builder.Services.AddSharedInfrastructure(builder.Configuration);
builder.Services.AddApplicationModules(builder.Configuration);
builder.Services.AddScoped<ILabScoreParameterProvider, CommercialLabScoreParameterProvider>();

// Handlers that depend on API-layer infrastructure (SignalR hub contexts) live here,
// not in a module — register the composition-root assembly too or they silently never run.
builder.Services.AddMediatR(cfg => cfg.RegisterServicesFromAssembly(typeof(Program).Assembly));
builder.Services.AddScoped<PrintGrid.Api.EventHandlers.UserNotificationSender>();

builder.Services.AddHangfire(config => config
    .UsePostgreSqlStorage(options => options.UseNpgsqlConnection(connectionString)));
builder.Services.AddHangfireServer();

builder.Services.AddScoped<AnalyzeModelJob>();
builder.Services.AddScoped<EmailDeliveryJob>();
// Registered explicitly like the other recurring jobs so the nightly calibration never
// depends on Hangfire's create-if-missing activator.
builder.Services.AddScoped<CalibrationNightlyJob>();

// Database-backed COD deadlines survive restarts; process immediately and every minute.
builder.Services.AddScoped<PrintGrid.Api.BackgroundServices.CodConfirmationDeadlineProcessor>();
builder.Services.AddHostedService<PrintGrid.Api.BackgroundServices.CodConfirmationDeadlineMonitorService>();

builder.Services.AddHealthChecks()
    .AddNpgSql(connectionString, name: "postgres")
    .AddRedis(redisConnection, name: "redis");

var app = builder.Build();

// Railway runs this command before replacing the running deployment. Use the
// same connection settings and module mappings as the API, without starting jobs.
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<PrintGridDbContext>();
    await db.Database.MigrateAsync();
    return;
}

var quoteSlicerOptions = app.Services
    .GetRequiredService<Microsoft.Extensions.Options.IOptions<PrintGrid.Modules.Customer.Infrastructure.Slicing.CuraQuoteOptions>>()
    .Value;
app.Logger.LogInformation(
    "Quote slicer startup check: {MachineCount} legacy mapping(s); active profiles now come from the database. Executable available: {ExecutableAvailable}",
    quoteSlicerOptions.Machines.Count,
    File.Exists(quoteSlicerOptions.ExecutablePath));

app.UseMiddleware<ExceptionHandlingMiddleware>();
app.UseSerilogRequestLogging();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}
else
{
    app.UseHsts();
    // Behind a TLS-terminating proxy (Railway et al.) the container only sees plain
    // HTTP; env var HttpsRedirection__Enabled=false keeps /health and API calls from
    // bouncing in a 307 loop. Keep it enabled for direct Kestrel/HTTPS hosts.
    if (app.Configuration.GetValue("HttpsRedirection:Enabled", true))
    {
        app.UseHttpsRedirection();
    }
}

app.UseCors("PrintGridSpa");
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

// Demo seeding removed (26/09): the product runs on real data only.
// A dedicated, explicit dev/demo data tool is scheduled as the W1 "Seed lại"
// task in planning/Plan-ToanDu-An.xlsx — never auto-run at startup.

app.MapControllers();
app.MapHub<OrderHub>("/hubs/orders");
app.MapHub<LabHub>("/hubs/labs");
app.MapHub<NotificationHub>("/hubs/notifications");
app.MapHealthChecks("/health");
app.MapHangfireDashboard("/jobs", new DashboardOptions
{
    Authorization = [new HangfireDashboardAuthorizationFilter()]
});

RecurringJob.AddOrUpdate<EmailDeliveryJob>(
    "email-outbox-delivery",
    job => job.ExecuteAsync(CancellationToken.None),
    Cron.Minutely());

// FR-SCHED-008 / BR-ESTIM-006: refit every machine's estimate factor once a day from the
// completed jobs of the last window. Off-peak (02:17) so it never competes with the scheduler.
RecurringJob.AddOrUpdate<CalibrationNightlyJob>(
    "estimation-calibration",
    job => job.ExecuteAsync(CancellationToken.None),
    "17 2 * * *");

app.Run();

/// <summary>Exposed for WebApplicationFactory in PrintGrid.IntegrationTests.</summary>
public partial class Program { }
