using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PrintGrid.Modules.Admin.Application.Configuration;

namespace PrintGrid.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/printing-catalog")]
public sealed class PrintingCatalogController(ISender sender) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken cancellationToken) =>
        Ok(await sender.Send(new GetPrintingCatalogQuery(), cancellationToken));
}
