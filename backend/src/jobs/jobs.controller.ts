import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Patch,
  Delete,
  UseGuards,
  Request,
  Query,
} from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@UseGuards(JwtAuthGuard)
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post()
  create(@Request() req: { user: { id: string } }, @Body() body: unknown) {
    return this.jobsService.create(req.user.id, body);
  }

  @Get()
  findAll(@Request() req: { user: { id: string } }, @Query() query: unknown) {
    return this.jobsService.findAll(req.user.id, query);
  }

  @Get(':id')
  findOne(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.jobsService.findOne(req.user.id, id);
  }

  @Patch(':id')
  update(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.jobsService.update(req.user.id, id, body);
  }

  @Patch(':id/status')
  updateStatus(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Body('status') status: unknown,
  ) {
    return this.jobsService.updateStatus(req.user.id, id, status);
  }

  @Patch(':id/follow-up')
  setFollowUp(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Body('followUpAt') followUpAt: unknown,
  ) {
    return this.jobsService.setFollowUp(req.user.id, id, followUpAt ?? null);
  }

  @Post(':id/match')
  computeMatch(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.jobsService.computeMatch(req.user.id, id);
  }

  @Delete(':id')
  remove(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.jobsService.remove(req.user.id, id);
  }
}
