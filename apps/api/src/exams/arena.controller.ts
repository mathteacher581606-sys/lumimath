import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PasscodeGuard } from './access.service';
import { ArenaService } from './arena.service';

@UseGuards(JwtAuthGuard, RolesGuard, PasscodeGuard)
@Controller('arena')
export class ArenaController {
  constructor(private arena: ArenaService) {}

  @Roles(Role.STUDENT)
  @Get('home')
  home(@CurrentUser() user: any) {
    return this.arena.home(user.id);
  }

  // { level, minutes, examId? | teacherId?, code? }
  @Roles(Role.STUDENT)
  @Post('start')
  start(@CurrentUser() user: any, @Body() body: any) {
    return this.arena.start(user.id, body);
  }

  // { examId }: luyện lại thử thách đã làm
  @Roles(Role.STUDENT)
  @Post('practice')
  practice(@CurrentUser() user: any, @Body() body: any) {
    return this.arena.startPractice(user.id, body);
  }

  @Roles(Role.STUDENT)
  @Get('challenge/:examId')
  challenge(@CurrentUser() user: any, @Param('examId') examId: string) {
    return this.arena.challenge(user.id, examId);
  }

  @Roles(Role.STUDENT)
  @Get('match/:id')
  result(@CurrentUser() user: any, @Param('id') id: string) {
    return this.arena.result(user.id, id);
  }

  // Thử thách 5 câu hôm nay
  @Roles(Role.STUDENT)
  @Post('daily')
  daily(@CurrentUser() user: any) {
    return this.arena.startDaily(user.id);
  }

  // Vinh danh: ?key=2026-11|season-2026&courseId=&className=
  @Roles(Role.STUDENT, Role.TEACHER)
  @Get('honors')
  honors(@CurrentUser() user: any, @Query() query: any) {
    return this.arena.honors(user, query);
  }

  // ?period=week|month|season&courseId=&className=
  @Roles(Role.STUDENT, Role.TEACHER)
  @Get('leaderboard')
  leaderboard(@CurrentUser() user: any, @Query() query: any) {
    return this.arena.leaderboard(user, query);
  }

  @Roles(Role.TEACHER)
  @Get('teacher')
  teacher(@CurrentUser() user: any) {
    return this.arena.teacherView(user.id);
  }

  // ?level=1..4&courseId=&className=
  @Roles(Role.TEACHER)
  @Get('teacher/scores')
  scores(@CurrentUser() user: any, @Query() query: any) {
    return this.arena.teacherScores(user.id, query);
  }

  // Xáo đề cho mọi thử thách của một loại: { level, on }
  @Roles(Role.TEACHER)
  @Patch('teacher/shuffle')
  shuffle(@CurrentUser() user: any, @Body() body: any) {
    return this.arena.setShuffle(user.id, body);
  }

  @Roles(Role.TEACHER)
  @Get('teacher/exam/:id')
  teacherExam(@CurrentUser() user: any, @Param('id') id: string) {
    return this.arena.teacherExamBoard(user.id, id);
  }
}
