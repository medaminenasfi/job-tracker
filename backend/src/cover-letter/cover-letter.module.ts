import { Module } from '@nestjs/common';
import { CoverLetterService } from './cover-letter.service';
import {
  CoverLetterController,
  CoverLetterResourceController,
} from './cover-letter.controller';
import { AiModule } from '../ai/ai.module';
import { DbModule } from '../db/db.module';

@Module({
  imports: [AiModule, DbModule],
  controllers: [CoverLetterController, CoverLetterResourceController],
  providers: [CoverLetterService],
  exports: [CoverLetterService],
})
export class CoverLetterModule {}
