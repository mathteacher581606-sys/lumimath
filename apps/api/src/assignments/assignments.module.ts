import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AiModule } from '../ai/ai.module';
import { MailModule } from '../mail/mail.module';
import { GamificationModule } from '../gamification/gamification.module';
import { ExamsModule } from '../exams/exams.module';
import { AssignmentsService } from './assignments.service';
import { AiGradingService } from './ai-grading.service';
import { AssignmentsController, ExamAssignmentsController } from './assignments.controller';
import { CommentTemplatesController } from './comment-templates.controller';
import { GradingSummaryController } from './grading-summary.controller';

@Module({
  imports: [PrismaModule, AiModule, MailModule, GamificationModule, ExamsModule],
  controllers: [
    AssignmentsController,
    ExamAssignmentsController,
    CommentTemplatesController,
    GradingSummaryController,
  ],
  providers: [AssignmentsService, AiGradingService],
  exports: [AssignmentsService],
})
export class AssignmentsModule {}
