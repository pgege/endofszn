import { HealthModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { CommerceClient } from './commerce.client';
import { ComputersService } from './computers.service';
import { Database } from './database';
import { Timings } from './timings';
import { DesignsGraphqlController } from './designs/designs-graphql.controller';
import { DesignsService } from './designs/designs.service';
import { InternalWorkspaceController } from './internal/internal-workspace.controller';
import { WorkspaceMcpController } from './mcp/workspace-mcp.controller';
import { WorkspaceMcpService } from './mcp/workspace-mcp.service';
import { SkillsClient } from './skills.client';
import { TasksService } from './tasks/tasks.service';

@Module({
  imports: [HealthModule.register('workspace', 'api/agent/workspace')],
  controllers: [WorkspaceMcpController, InternalWorkspaceController, DesignsGraphqlController],
  providers: [Database, Timings, CommerceClient, SkillsClient, TasksService, ComputersService, WorkspaceMcpService, DesignsService],
})
export class AppModule {}
