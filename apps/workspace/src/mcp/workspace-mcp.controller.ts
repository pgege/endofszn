import { All, Controller, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { WorkspaceMcpService } from './workspace-mcp.service';

function jsonRpcError(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

@Controller('api/agent/workspace')
export class WorkspaceMcpController {
  constructor(private mcp: WorkspaceMcpService) {}

  @Post('mcp')
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.mcp.gatewayAllowed(req)) return jsonRpcError(res, 401, 'Unknown caller');
    await this.mcp.handle(req, res);
  }

  @All('mcp')
  other(@Res() res: Response): void {
    jsonRpcError(res, 405, 'This MCP server is stateless: send JSON-RPC requests with POST');
  }
}
