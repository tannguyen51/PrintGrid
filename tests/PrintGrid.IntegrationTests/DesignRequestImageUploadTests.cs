using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using NSubstitute;
using PrintGrid.Api.Authorization;
using PrintGrid.Api.Controllers;
using PrintGrid.Api.Middleware;
using PrintGrid.Infrastructure.Shared.FileStorage;
using PrintGrid.Modules.Customer.Application.Commands.DesignRequests;
using PrintGrid.Modules.Customer.Domain.Entities;
using PrintGrid.Modules.Customer.Domain.Repositories;
using PrintGrid.SharedKernel.Interfaces;

namespace PrintGrid.IntegrationTests;

public sealed class DesignRequestImageUploadTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(5)]
    public async Task Multipart_images_bind_and_can_be_attached_to_a_design_request(int count)
    {
        using var fixture = new Fixture();
        using var form = Images(count);

        var upload = await fixture.Client.PostAsync("/api/v1/design-requests/images", form);

        upload.StatusCode.Should().Be(HttpStatusCode.OK, await upload.Content.ReadAsStringAsync());
        var result = await upload.Content.ReadFromJsonAsync<UploadedImages>();
        result!.ImageKeys.Should().HaveCount(count).And.OnlyHaveUniqueItems();
        result.ImageKeys.Should().OnlyContain(key => key.StartsWith($"design/{fixture.CustomerId}/") && key.EndsWith(".png"));
        await fixture.Files.Received(count).UploadAsync("printgrid-photos", Arg.Any<string>(), Arg.Any<Stream>(), "image/png", Arg.Any<CancellationToken>());

        var create = await fixture.Client.PostAsJsonAsync("/api/v1/design-requests",
            new CreateDesignRequestBody("Reference part", "Design a replacement enclosure", result.ImageKeys));

        create.StatusCode.Should().Be(HttpStatusCode.Created, await create.Content.ReadAsStringAsync());
        var request = await create.Content.ReadFromJsonAsync<DesignRequestDto>();
        request!.CustomerId.Should().Be(fixture.CustomerId);
        request.ReferenceImageKeys.Should().Equal(result.ImageKeys);
        request.Status.Should().Be("Pending");
        await fixture.Requests.Received(1).AddAsync(Arg.Is<DesignRequest>(r => r.Id == request.Id), Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData(0, "image/png", 68)]
    [InlineData(6, "image/png", 68)]
    [InlineData(1, "text/plain", 68)]
    [InlineData(1, "image/png", 0)]
    [InlineData(1, "image/png", 5 * 1024 * 1024 + 1)]
    public async Task Invalid_images_are_rejected_before_storage(int count, string contentType, int bytes)
    {
        using var fixture = new Fixture();
        using var form = Images(count, contentType, bytes);

        var response = await fixture.Client.PostAsync("/api/v1/design-requests/images", form);

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest, await response.Content.ReadAsStringAsync());
        await fixture.Files.DidNotReceiveWithAnyArgs().UploadAsync(null!, null!, null!, null!);
    }

    private static MultipartFormDataContent Images(int count, string contentType = "image/png", int? bytes = null)
    {
        var form = new MultipartFormDataContent();
        for (var i = 0; i < count; i++)
        {
            var content = bytes.HasValue ? new byte[bytes.Value]
                : Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=");
            var image = new ByteArrayContent(content);
            image.Headers.ContentType = new MediaTypeHeaderValue(contentType);
            form.Add(image, "images", $"reference-{i}.png");
        }
        // Keep the empty request valid multipart so the action handles its missing image list.
        if (count == 0) form.Add(new StringContent(""), "unused");
        return form;
    }

    private sealed record UploadedImages(string[] ImageKeys);

    private sealed class Fixture : IDisposable
    {
        private readonly TestServer _server;
        public Guid CustomerId { get; } = Guid.NewGuid();
        public HttpClient Client { get; }
        public IFileStorage Files { get; } = Substitute.For<IFileStorage>();
        public IDesignRequestRepository Requests { get; } = Substitute.For<IDesignRequestRepository>();

        public Fixture()
        {
            var handler = new CreateDesignRequestCommandHandler(Requests, Substitute.For<IUnitOfWork>());
            var sender = Substitute.For<ISender>();
            sender.Send(Arg.Any<CreateDesignRequestCommand>(), Arg.Any<CancellationToken>())
                .Returns(call => handler.Handle(call.Arg<CreateDesignRequestCommand>(), call.Arg<CancellationToken>()));
            Files.UploadAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<Stream>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
                .Returns(call => $"{call.ArgAt<string>(0)}/{call.ArgAt<string>(1)}");

            _server = new TestServer(new WebHostBuilder()
                .ConfigureServices(services =>
                {
                    services.AddLogging();
                    services.AddAuthentication();
                    services.AddAuthorization(options =>
                        options.AddPolicy(Policies.RequireCustomer, policy => policy.RequireRole(Roles.Customer)));
                    services.AddSingleton(sender);
                    services.AddSingleton(Files);
                    services.AddSingleton<IOptions<MinioOptions>>(Options.Create(new MinioOptions()));
                    services.AddControllers().AddApplicationPart(typeof(DesignRequestsController).Assembly);
                })
                .Configure(app =>
                {
                    app.UseMiddleware<ExceptionHandlingMiddleware>();
                    app.UseRouting();
                    app.Use(async (context, next) =>
                    {
                        context.User = new ClaimsPrincipal(new ClaimsIdentity(
                            [new Claim(ClaimTypes.NameIdentifier, CustomerId.ToString()), new Claim(ClaimTypes.Role, Roles.Customer)], "Test"));
                        await next();
                    });
                    app.UseAuthorization();
                    app.UseEndpoints(endpoints => endpoints.MapControllers());
                }));
            Client = _server.CreateClient();
        }

        public void Dispose()
        {
            Client.Dispose();
            _server.Dispose();
        }
    }
}
