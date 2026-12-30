import { Body, Controller, Delete, Get, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MockService } from './mock.service';

/** Kỳ thi thử có lịch. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('mock')
export class MockController {
  constructor(private mock: MockService) {}

  @Roles(Role.STUDENT)
  @Get('mine')
  mine(@CurrentUser() user: any) {
    return this.mock.listMine(user.id);
  }

  @Roles(Role.TEACHER)
  @Get('options')
  options(@CurrentUser() user: any) {
    return this.mock.options(user.id);
  }

  @Roles(Role.TEACHER)
  @Get()
  list(@CurrentUser() user: any) {
    return this.mock.list(user.id);
  }

  // { title, examId, courseId?, minutes, openAt, closeAt, resultsAt, shuffle? }
  @Roles(Role.TEACHER)
  @Post()
  create(@CurrentUser() user: any, @Body() body: any) {
    return this.mock.create(user.id, body);
  }

  @Roles(Role.STUDENT)
  @Get(':id/lobby')
  lobby(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mock.lobbyView(user.id, id);
  }

  @Roles(Role.STUDENT)
  @Post(':id/start')
  start(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mock.start(user.id, id);
  }

  @Roles(Role.STUDENT)
  @Get(':id/result')
  result(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mock.result(user.id, id);
  }

  @Roles(Role.TEACHER)
  @Get(':id/live')
  live(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mock.live(user.id, id);
  }

  @Roles(Role.TEACHER)
  @Get(':id/report')
  report(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mock.report(user.id, id);
  }

  @Roles(Role.TEACHER)
  @Get(':id/export')
  async exportXlsx(@CurrentUser() user: any, @Param('id') id: string, @Res() res: Response) {
    const { buffer, title } = await this.mock.exportXlsx(user.id, id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${title}.xlsx`)}`);
    res.send(buffer);
  }

  // Đổi tên, đổi giờ, { closeNow: true }, { publishNow: true }
  @Roles(Role.TEACHER)
  @Patch(':id')
  update(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.mock.update(user.id, id, body);
  }

  @Roles(Role.TEACHER)
  @Delete(':id')
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mock.remove(user.id, id);
  }
}
