import { All, BadRequestException, Body, Controller, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isInternal, sameSecret } from '../internal/internal-key.guard';
import { AuditInputError, type AuditDevice, type PageAudit } from './page-audit';
import { ReviewMcpService } from './review-mcp.service';

function jsonRpcError(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

@Controller()
export class ReviewController {
  constructor(private readonly mcp: ReviewMcpService) {}

  @Post('api/agent/review/mcp')
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    const gatewayKey = process.env.GATEWAY_API_KEY;
    if (gatewayKey && !sameSecret(req.header('x-gateway-key') ?? '', gatewayKey)) return jsonRpcError(res, 401, 'Unknown caller');
    await this.mcp.handle(req, res);
  }

  @All('api/agent/review/mcp')
  other(@Res() res: Response): void {
    jsonRpcError(res, 405, 'This MCP server is stateless: send JSON-RPC requests with POST');
  }

  @Post('internal/review/audit')
  async audit(@Req() req: Request, @Body() body: { url?: unknown; devices?: unknown }): Promise<PageAudit> {
    if (!isInternal(req)) throw new UnauthorizedException();
    const devices = (Array.isArray(body.devices) ? body.devices : ['mobile', 'desktop']).filter((device): device is AuditDevice => device === 'mobile' || device === 'desktop');
    if (typeof body.url !== 'string' || !devices.length) throw new BadRequestException('url and devices are required');
    try {
      return await this.mcp.audit(body.url, devices);
    } catch (error) {
      if (error instanceof AuditInputError) throw new BadRequestException(error.message);
      throw error;
    }
  }
}
