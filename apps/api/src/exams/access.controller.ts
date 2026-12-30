import { Body, Controller, Get, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AccessService } from './access.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('access')
export class AccessController {
  constructor(private access: AccessService) {}

  @Roles(Role.STUDENT)
  @Get('me')
  async me(@CurrentUser() user: any) {
    return { locked: await this.access.locked(user.id) };
  }

  @Roles(Role.STUDENT)
  @Post('redeem')
  redeem(@CurrentUser() user: any, @Body() body: any, @Req() req: any) {
    return this.access.redeem(user.id, body?.code, req.ip || '');
  }

  // ?state=free|used|revoked&q=&page=
  @Roles(Role.TEACHER)
  @Get('codes')
  list(@CurrentUser() user: any, @Query() query: any) {
    return this.access.list(user.id, query);
  }

  @Roles(Role.TEACHER)
  @Get('codes/export')
  async exportCodes(@CurrentUser() user: any, @Query() query: any, @Res() res: Response) {
    const buffer = await this.access.exportXlsx(user.id, query);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="passcode.xlsx"');
    res.send(buffer);
  }

  @Roles(Role.TEACHER)
  @Post('codes')
  generate(@CurrentUser() user: any, @Body() body: any) {
    return this.access.generate(user.id, body?.count);
  }

  @Roles(Role.TEACHER)
  @Patch('codes/:id')
  revoke(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.access.revoke(user.id, id, !!body?.revoked);
  }

  // Bật / tắt việc bắt nhập passcode
  @Roles(Role.TEACHER)
  @Patch('gate')
  gate(@Body() body: any) {
    return this.access.setGate(!!body?.on);
  }
}
