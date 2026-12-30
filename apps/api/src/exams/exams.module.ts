import { Module } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { PracticeService } from './practice.service';
import { ArenaService } from './arena.service';
import { ArenaController } from './arena.controller';
import { ExamsController } from './exams.controller';
import { GamificationModule } from '../gamification/gamification.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [GamificationModule, AiModule],
  controllers: [ExamsController, ArenaController],
  providers: [ExamsService, PracticeService, ArenaService],
  exports: [ExamsService],
})
export class ExamsModule {}
