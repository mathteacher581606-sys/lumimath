import { Module } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { PracticeService } from './practice.service';
import { ArenaService } from './arena.service';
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
  controllers: [ExamsController, ArenaController, MockController, AccessController],
  providers: [ExamsService, PracticeService, ArenaService, MockService, AccessService, PasscodeGuard],
  exports: [ExamsService],
})
export class ExamsModule {}
