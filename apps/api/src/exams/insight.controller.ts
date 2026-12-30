import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { InsightService } from './insight.service';

/** Báo lỗi câu hỏi và phân tích lớp. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('insight')
export class InsightController {
  constructor(private insight: InsightService) {}

  // { attemptId, itemId, reason: ANSWER|CONTENT|IMAGE|SOLUTION, note? }
  @Roles(Role.STUDENT)
  @Post('report')
  report(@CurrentUser() user: any, @Body() body: any) {
    return this.insight.report(user.id, body);
  }

  @Roles(Role.TEACHER)
  @Get('questions')
  questions(@CurrentUser() user: any) {
    return this.insight.questions(user.id);
  }

  // { status: FIXED|REJECTED, reply? }
  @Roles(Role.TEACHER)
  @Post('questions/:id/resolve')
  resolve(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.insight.resolve(user.id, id, body);
  }

  // ?courseId=&className=&days=30|90|365
  @Roles(Role.TEACHER)
  @Get('class')
  classView(@CurrentUser() user: any, @Query() query: any) {
    return this.insight.classView(user.id, query);
  }
}
