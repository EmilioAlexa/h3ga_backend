import { Module } from '@nestjs/common';
import { DiagnosticoPdfController } from './diagnostico-pdf.controller';
import { F1PdfService } from './pdf/f1-pdf.service';

@Module({
  controllers: [DiagnosticoPdfController],
  providers: [F1PdfService],
  exports: [F1PdfService],
})
export class DiagnosticoPdfModule {}
