import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { CoverLetterService } from './cover-letter.service';
import {
  updateCoverLetterSchema,
  createCoverLetterSchema,
  generateOptionsSchema,
  updateFieldsSchema,
  attachSchema,
  rewriteSchema,
} from './cover-letter.schemas';

@Controller('jobs')
export class CoverLetterController {
  constructor(private readonly service: CoverLetterService) {}

  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':id/cover-letter')
  async generate(
    @Param('id') jobId: string,
    @Req() req: { user: { id: string } },
    @Body() body?: unknown,
  ) {
    const parsed = generateOptionsSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.generate(jobId, req.user.id, parsed.data);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get(':id/cover-letters')
  async list(@Param('id') jobId: string, @Req() req: { user: { id: string } }) {
    await this.service.assertJobOwnership(jobId, req.user.id);
    return this.service.listByJob(jobId, req.user.id);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('cover-letters/:id')
  async getOne(@Param('id') id: string, @Req() req: { user: { id: string } }) {
    const letter = await this.service.getById(id, req.user.id);
    if (!letter) throw new NotFoundException('Cover letter not found');
    return letter;
  }

  @UseGuards(AuthGuard('jwt'))
  @Patch('cover-letters/:id')
  async update(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
    @Body() body: unknown,
  ) {
    const parsed = updateCoverLetterSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.update(id, req.user.id, parsed.data.content);
  }

  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('cover-letters/:id/regenerate')
  async regenerate(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
    @Body() body?: unknown,
  ) {
    const parsed = generateOptionsSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.regenerate(id, req.user.id, parsed.data);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('cover-letters/:id/restore-previous')
  async restorePrevious(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
  ) {
    return this.service.restorePrevious(id, req.user.id);
  }

  @UseGuards(AuthGuard('jwt'))
  @Delete('cover-letters/:id')
  async delete(@Param('id') id: string, @Req() req: { user: { id: string } }) {
    await this.service.delete(id, req.user.id);
    return { deleted: true };
  }
}

// Standalone cover-letter resource: list/create/duplicate/attach/rewrite without
// going through the per-job routes. AuthGuard on every handler.
@Controller('cover-letters')
export class CoverLetterResourceController {
  constructor(private readonly service: CoverLetterService) {}

  @UseGuards(AuthGuard('jwt'))
  @Get()
  async list(@Req() req: { user: { id: string } }) {
    return this.service.list(req.user.id);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post()
  async create(@Req() req: { user: { id: string } }, @Body() body: unknown) {
    const parsed = createCoverLetterSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.create(req.user.id, parsed.data);
  }

  @UseGuards(AuthGuard('jwt'))
  @Patch(':id/fields')
  async updateFields(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
    @Body() body: unknown,
  ) {
    const parsed = updateFieldsSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.updateFields(id, req.user.id, parsed.data);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post(':id/duplicate')
  async duplicate(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
  ) {
    return this.service.duplicate(id, req.user.id);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post(':id/attach')
  async attach(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
    @Body() body: unknown,
  ) {
    const parsed = attachSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.attachToJob(id, req.user.id, parsed.data.job_id);
  }

  @UseGuards(AuthGuard('jwt'))
  @Delete(':id')
  async delete(@Param('id') id: string, @Req() req: { user: { id: string } }) {
    await this.service.delete(id, req.user.id);
    return { deleted: true };
  }

  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':id/rewrite')
  async rewrite(
    @Param('id') id: string,
    @Req() req: { user: { id: string } },
    @Body() body: unknown,
  ) {
    const parsed = rewriteSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid input',
      );
    }
    return this.service.rewriteBody(
      id,
      req.user.id,
      parsed.data.action,
      parsed.data.target_language,
    );
  }
}
