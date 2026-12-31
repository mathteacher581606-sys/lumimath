import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { StudyService } from './study.service';
import { TheoryService } from './theory.service';
import { AskService } from './ask.service';

/** Góc ôn tập của học sinh: sổ câu sai, mục tiêu, kế hoạch tuần, lý thuyết, hỏi thầy cô. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STUDENT)
@Controller('study')
export class StudyController {
  constructor(
    private study: StudyService,
    private theory: TheoryService,
    private asks: AskService,
  ) {}

  @Get('home')
  home(@CurrentUser() user: any) {
    return this.study.home(user.id);
  }

  // ?show=due|learning|done&topicId=&reason=&page=
  @Get('wrong')
  wrong(@CurrentUser() user: any, @Query() query: any) {
    return this.study.wrong(user.id, query);
  }

  // { topicId? }
  @Post('review')
  review(@CurrentUser() user: any, @Body() body: any) {
    return this.study.review(user.id, body);
  }

  // { attemptId, itemId, reason }
  @Post('reason')
  reason(@CurrentUser() user: any, @Body() body: any) {
    return this.study.setReason(user.id, body);
  }

  @Get('goal')
  goal(@CurrentUser() user: any) {
    return this.study.goal(user.id);
  }

  // { target, examDate?: yyyy-mm-dd, pace: 1|2|3 }
  @Put('goal')
  setGoal(@CurrentUser() user: any, @Body() body: any) {
    return this.study.setGoal(user.id, body);
  }

  @Post('replan')
  async replan(@CurrentUser() user: any) {
    await this.study.replan(user.id);
    return this.study.goal(user.id);
  }

  @Get('attempt/:id')
  attempt(@CurrentUser() user: any, @Param('id') id: string) {
    return this.asks.forAttempt(user.id, id);
  }

  @Get('theory/:topicId')
  read(@CurrentUser() user: any, @Param('topicId') topicId: string) {
    return this.theory.read(user.id, topicId);
  }

  @Get('asks')
  mine(@CurrentUser() user: any) {
    return this.asks.mine(user.id);
  }

  // { attemptId, itemId, text, images? }
  @Post('asks')
  ask(@CurrentUser() user: any, @Body() body: any) {
    return this.asks.ask(user.id, body);
  }

  @Delete('asks/:id')
  withdraw(@CurrentUser() user: any, @Param('id') id: string) {
    return this.asks.withdraw(user.id, id);
  }
}

/** Phần của thầy cô: trả lời câu hỏi, gắn lý thuyết cho chủ đề. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TEACHER)
@Controller('study-admin')
export class StudyAdminController {
  constructor(
    private theory: TheoryService,
    private asks: AskService,
  ) {}

  // ?answered=1
  @Get('asks')
  inbox(@CurrentUser() user: any, @Query('answered') answered?: string) {
    return this.asks.inbox(user.id, answered === '1');
  }

  // { text, images?, shared? }
  @Post('questions/:id/explain')
  explain(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.asks.explain(user.id, id, body);
  }

  @Patch('explains/:id')
  edit(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.asks.editExplain(user.id, id, body);
  }

  @Get('theory')
  list(@CurrentUser() user: any) {
    return this.theory.list(user.id);
  }

  @Get('theory/:topicId')
  get(@CurrentUser() user: any, @Param('topicId') topicId: string) {
    return this.theory.get(user.id, topicId);
  }

  // { content, lessonId }
  @Put('theory/:topicId')
  save(@CurrentUser() user: any, @Param('topicId') topicId: string, @Body() body: any) {
    return this.theory.save(user.id, topicId, body);
  }
}
