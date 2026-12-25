import { Module } from '@nestjs/common';
import { AnalysesModule } from '../analyses/analyses.module';
import { ProjectsModule } from '../projects/projects.module';
import { CiController } from './ci.controller';

@Module({
  imports: [ProjectsModule, AnalysesModule],
  controllers: [CiController],
})
export class CiModule {}
