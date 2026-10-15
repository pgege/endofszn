import { All, Controller, Get, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isAudience, RecipeLibrary } from '../recipes/recipe-library';
import { SkillsMcpService } from './skills-mcp.service';

function jsonRpcError(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

@Controller('api/agent/skills')
export class SkillsMcpController {
  constructor(
    private mcp: SkillsMcpService,
    private library: RecipeLibrary,
  ) {}

  @Get('catalog/:audience')
  catalog(@Param('audience') audience: string, @Res() res: Response): void {
    if (!isAudience(audience)) {
      throw new NotFoundException('Unknown assistant');
    }
    res.type('text/markdown').send(this.library.catalog(audience));
  }

  @Post('mcp')
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.mcp.gatewayAllowed(req)) {
      return jsonRpcError(res, 401, 'Unknown caller');
    }
    await this.mcp.handle(req, res);
  }

  @All('mcp')
  other(@Res() res: Response): void {
    jsonRpcError(res, 405, 'This MCP server is stateless: send JSON-RPC requests with POST');
  }
}
