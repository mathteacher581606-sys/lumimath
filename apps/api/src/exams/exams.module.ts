import { Module } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { PracticeService } from './practice.service';
import { ArenaService } from './arena.service';
import { InsightService } from './insight.service';
import { InsightController } from './insight.controller';
import { StudyService } from './study.service';
import { TheoryService } from './theory.service';
import { AskService } from './ask.service';
import { StudyAdminController, StudyController } from './study.controller';
import { MockService } from './mock.service';
import { MockController } from './mock.controller';
import { AccessService, PasscodeGuard } from './access.service';
import { AccessController } from './access.controller';
import { ArenaController } from './arena.controller';
import { ExamsController } from './exams.controller';
import { GamificationModule } from '../gamification/gamification.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [GamificationModule, AiModule],
  controllers: [ExamsController, ArenaController, MockController, AccessController, InsightController, StudyController, StudyAdminController],
  providers: [ExamsService, PracticeService, ArenaService, MockService, AccessService, PasscodeGuard, InsightService, StudyService, TheoryService, AskService],
  exports: [ExamsService],
})
export class ExamsModule {}
