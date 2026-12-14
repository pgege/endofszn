import { HealthModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { StudioModule } from '@pgege/kaboo-studio';
import { endofsznHost } from './hosts/endofszn';

@Module({
  imports: [HealthModule.register('studio'), StudioModule.forRoot({ host: endofsznHost })],
})
export class AppModule {}
