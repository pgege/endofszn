import { HealthModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { CommerceClient } from './commerce.client';
import { InternalSkillsController } from './internal/internal-skills.controller';
import { SkillsMcpController } from './mcp/skills-mcp.controller';
import { SkillsMcpService } from './mcp/skills-mcp.service';
import { RecipeLibrary } from './recipes/recipe-library';

@Module({
  imports: [HealthModule.register('skills', 'api/agent/skills')],
  controllers: [SkillsMcpController, InternalSkillsController],
  providers: [RecipeLibrary, CommerceClient, SkillsMcpService],
})
export class AppModule {}
