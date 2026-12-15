import { contractStorageProvider } from './contratos/documentos/contract-storage.provider';
import { ContractSchemaService } from './contratos/contract-schema.service';
import { ContractDocumentsService } from './contratos/documentos/contract-documents.service';
import { ContractDocumentsController } from './contratos/documentos/contract-documents.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RolesGuard } from '../roles/guards/roles.guard';
import { CatalogosController } from './catalogos/catalogos.controller';
import { CatalogosService } from './catalogos/catalogos.service';
import { ContratosController } from './contratos/contratos.controller';
import { ContratosService } from './contratos/contratos.service';
import { PagosController } from './pagos/pagos.controller';
import { PagosService } from './pagos/pagos.service';
import { PagosProgramadosController } from './pagos-programados/pagos-programados.controller';
import { PagosProgramadosService } from './pagos-programados/pagos-programados.service';
import { EvidenciasController } from './evidencias/evidencias.controller';
import { EvidenciasService } from './evidencias/evidencias.service';
import { StorageModule } from './evidencias/storage/storage.module';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { ComisionesController } from './comisiones/comisiones.controller';
import { ComisionesService } from './comisiones/comisiones.service';
import { CortesFinancierosController } from './cortes-financieros/cortes-financieros.controller';
import { CortesFinancierosService } from './cortes-financieros/cortes-financieros.service';
import { PrenominasController } from './prenomina/prenomina.controller';
import { PrenominasService } from './prenomina/prenomina.service';
import { ReportesFinancierosController } from './reportes/reportes.controller';
import { ReportesFinancierosService } from './reportes/reportes.service';
import { FinancialDashboardController } from './dashboard/financial-dashboard.controller';
import { FinancialDashboardService } from './dashboard/financial-dashboard.service';

import { NotificacionesController } from './notificaciones/notificaciones.controller';
import { NotificacionesService } from './notificaciones/notificaciones.service';

@Module({
  imports: [
    AuthModule,
    StorageModule,
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        limits: {
          fileSize: config.getOrThrow<number>('storage.maxFileSizeMb') * 1024 * 1024,
          files: 1,
          fields: 0,
          parts: 1,
        },
      }),
    }),
  ],
  controllers: [
    ContractDocumentsController,
    CatalogosController,
    ContratosController,
    PagosController,
    PagosProgramadosController,
    EvidenciasController,
    ComisionesController,
    CortesFinancierosController,
    PrenominasController,
    ReportesFinancierosController,
    FinancialDashboardController,
    NotificacionesController,
  ],
  providers: [
    contractStorageProvider,
    ContractSchemaService,
    ContractDocumentsService,
    CatalogosService,
    ContratosService,
    PagosService,
    PagosProgramadosService,
    EvidenciasService,
    ComisionesService,
    CortesFinancierosService,
    PrenominasService,
    ReportesFinancierosService,
    FinancialDashboardService,
    NotificacionesService,
    RolesGuard,
  ],
})
export class FinanzasModule {}
