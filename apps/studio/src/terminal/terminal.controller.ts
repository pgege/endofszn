import { All, Controller, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isInternal, sameSecret } from '../internal/internal-key.guard';
import { TerminalMcpService } from './terminal-mcp.service';

function jsonRpcError(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

@Controller()
export class TerminalController {
  constructor(private readonly mcp: TerminalMcpService) {}

  @Post('api/agent/studio/mcp')
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    const gatewayKey = process.env.GATEWAY_API_KEY;
    if (gatewayKey && !isInternal(req) && !sameSecret(req.header('x-gateway-key') ?? '', gatewayKey)) return jsonRpcError(res, 401, 'Unknown caller');
    await this.mcp.handle(req, res);
  }

  @All('api/agent/studio/mcp')
  other(@Res() res: Response): void {
    jsonRpcError(res, 405, 'This MCP server is stateless: send JSON-RPC requests with POST');
  }
}
