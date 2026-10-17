import { HealthModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { PageReviewService } from './review/page-review.service';
import { ReviewController } from './review/review.controller';
import { ReviewMcpService } from './review/review-mcp.service';

@Module({
  imports: [HealthModule.register('review', 'api/agent/review')],
  controllers: [ReviewController],
  providers: [PageReviewService, ReviewMcpService],
})
export class AppModule {}
