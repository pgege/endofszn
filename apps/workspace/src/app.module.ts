import { HealthModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { CommerceClient } from './commerce.client';
import { ComputersService } from './computers.service';
import { InternalWorkspaceController } from './internal/internal-workspace.controller';
import { WorkspaceMcpController } from './mcp/workspace-mcp.controller';
import { WorkspaceMcpService } from './mcp/workspace-mcp.service';
import { SkillsClient } from './skills.client';

@Module({
  imports: [HealthModule.register('workspace', 'api/agent/workspace')],
  controllers: [WorkspaceMcpController, InternalWorkspaceController],
  providers: [CommerceClient, SkillsClient, ComputersService, WorkspaceMcpService],
})
export class AppModule {}
