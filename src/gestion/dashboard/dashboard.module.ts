import { Module } from '@nestjs/common';
import { AvisosModule } from '../avisos/avisos.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

// AvisosModule aporta el Reloj compartido (el mismo que fijan las pruebas de avisos, etapas y clientes).
@Module({ imports: [AvisosModule], controllers: [DashboardController], providers: [DashboardService] })
export class DashboardModule {}
