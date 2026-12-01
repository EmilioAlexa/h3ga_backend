import { Module } from '@nestjs/common';
import { F0PdfController } from './f0-pdf.controller';
import { F0PdfService } from './pdf/f0-pdf.service';

@Module({
  controllers: [F0PdfController],
  providers: [F0PdfService],
  exports: [F0PdfService],
})
export class ClientesPdfModule {}
