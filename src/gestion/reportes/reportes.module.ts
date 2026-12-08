import { Module } from '@nestjs/common';
import { AvisosModule } from '../avisos/avisos.module';
import { ReportesController } from './reportes.controller';
import { ReportesService } from './reportes.service';

// AvisosModule aporta el Reloj compartido (el mismo que fijan las pruebas de avisos, etapas y dashboard).
@Module({ imports: [AvisosModule], controllers: [ReportesController], providers: [ReportesService] })
export class ReportesModule {}
