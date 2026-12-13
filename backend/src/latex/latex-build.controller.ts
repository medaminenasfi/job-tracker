import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import { Response } from 'express';
import { LatexBuildService } from './latex-build.service';
import { LatexPreviewService, previewDataUrl } from './latex-preview.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  buildCoverLetterSchema,
  BuildCoverLetterInput,
} from './latex-build.schemas';

@UseGuards(JwtAuthGuard)
@Controller('cvs/build')
export class LatexBuildController {
  constructor(
    private readonly builds: LatexBuildService,
    private readonly previews: LatexPreviewService,
  ) {}

  // Compiling is container/CPU-expensive, so it gets its own budget, separate
  // from the AI-call cap.
  @Post()
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  create(@Request() req: { user: { id: string } }, @Body() body: unknown) {
    return this.builds.create(req.user.id, body);
  }

  // Live split-view preview (Phase 6): same escape → merge → sandbox flow as a
  // final build, but ephemeral and rate-limited far more generously because it
  // fires on every typing pause. A newer request supersedes an in-flight one
  // (409), which the client discards.
  @Post('preview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async preview(
    @Request() req: { user: { id: string } },
    @Body() body: unknown,
  ) {
    const result = await this.previews.renderUserBuild(req.user.id, body);
    return { image: previewDataUrl(result.png), cached: result.cached };
  }

  @Get(':id')
  findOne(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.builds.findOne(req.user.id, id);
  }

  @Delete(':id')
  remove(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.builds.remove(req.user.id, id);
  }

  @Get(':id/file')
  async download(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    // Ownership-checked: another user's build id is a 404, never a download.
    const build = await this.builds.findOne(req.user.id, id);
    const filePath = join(this.builds.storageDir, `${id}.pdf`);
    if (build.status !== 'ready' || !existsSync(filePath)) {
      res.status(404).json({ message: 'PDF not ready' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="cv-${id}.pdf"`);
    createReadStream(filePath).pipe(res);
  }

  // ==================== COVER LETTER BUILDS (MVP4 Phase 2) ====================

  @Post('cover-letter')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  async buildCoverLetter(@Request() req: { user: { id: string } }, @Body() body: unknown) {
    return this.builds.buildCoverLetter(req.user.id, body);
  }

  @Post('cover-letter/preview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async previewCoverLetter(
    @Request() req: { user: { id: string } },
    @Body() body: unknown,
  ) {
    const result = await this.previews.renderUserCoverLetterBuild(
      req.user.id,
      body,
    );
    return { image: previewDataUrl(result.png), cached: result.cached };
  }

  @Get('cover-letter/:id')
  async findCoverLetter(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.builds.findCoverLetter(req.user.id, id);
  }

  @Get('cover-letter/:id/file')
  async downloadCoverLetter(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const build = await this.builds.findCoverLetter(req.user.id, id);
    const filePath = join(this.builds.storageDir, `${id}.pdf`);
    if (build.status !== 'ready' || !existsSync(filePath)) {
      res.status(404).json({ message: 'PDF not ready' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="cover-letter-${id}.pdf"`);
    createReadStream(filePath).pipe(res);
  }

  @Delete('cover-letter/:id')
  removeCoverLetter(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.builds.removeCoverLetter(req.user.id, id);
  }
}
