import { All, BadRequestException, Body, Controller, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Device, PageAudit, PageReviewService, ReviewInputError } from './page-review.service';
import { ReviewMcpService, sameSecret } from './review-mcp.service';

function jsonRpcError(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

@Controller()
export class ReviewController {
  constructor(
    private mcp: ReviewMcpService,
    private reviews: PageReviewService,
  ) {}

  @Post('api/agent/review/mcp')
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.mcp.gatewayAllowed(req)) {
      return jsonRpcError(res, 401, 'Unknown caller');
    }
    await this.mcp.handle(req, res);
  }

  @All('api/agent/review/mcp')
  other(@Res() res: Response): void {
    jsonRpcError(res, 405, 'This MCP server is stateless: send JSON-RPC requests with POST');
  }

  @Post('internal/review/audit')
  async audit(@Req() req: Request, @Body() body: { url?: unknown; devices?: unknown }): Promise<PageAudit> {
    const key = process.env.COMMERCE_INTERNAL_KEY;
    if (!key || !sameSecret(req.header('x-internal-key') ?? '', key)) {
      throw new UnauthorizedException();
    }
    const devices = (Array.isArray(body.devices) ? body.devices : ['mobile', 'desktop']).filter(
      (device): device is Device => device === 'mobile' || device === 'desktop',
    );
    if (typeof body.url !== 'string' || !devices.length) {
      throw new BadRequestException('url and devices are required');
    }
    try {
      return await this.reviews.audit(body.url, devices);
    } catch (error) {
      if (error instanceof ReviewInputError) throw new BadRequestException(error.message);
      throw error;
    }
  }
}
