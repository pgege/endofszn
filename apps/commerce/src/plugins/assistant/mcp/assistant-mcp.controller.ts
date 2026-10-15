import { All, Controller, Param, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { AssistantMcpService, isAudience } from './assistant-mcp.service';

function jsonRpcError(res: Response, status: number, message: string): void {
    res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

@Controller('api/agent/mcp')
export class AssistantMcpController {
    constructor(private mcp: AssistantMcpService) {}

    @Post(':audience')
    async post(@Param('audience') audience: string, @Req() req: Request, @Res() res: Response): Promise<void> {
        if (!isAudience(audience)) {
            return jsonRpcError(res, 404, 'Unknown assistant');
        }
        if (!this.mcp.gatewayAllowed(req)) {
            return jsonRpcError(res, 401, 'Unknown caller');
        }
        await this.mcp.handle(audience, req, res);
    }

    @All(':audience')
    other(@Res() res: Response): void {
        jsonRpcError(res, 405, 'This MCP server is stateless: send JSON-RPC requests with POST');
    }
}
