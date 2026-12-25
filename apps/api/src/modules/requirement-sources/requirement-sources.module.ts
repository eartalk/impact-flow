import { Module } from '@nestjs/common';
import { RequirementSourcesController } from './requirement-sources.controller';
import { RequirementSourcesService } from './requirement-sources.service';

@Module({
  controllers: [RequirementSourcesController],
  providers: [RequirementSourcesService],
  exports: [RequirementSourcesService],
})
export class RequirementSourcesModule {}
