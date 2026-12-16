
import { Module } from '@nestjs/common';

import { FormatosInstitucionalesService } from './formatos-institucionales/formatos-institucionales.service';
import { FormatosInstitucionalesController } from './formatos-institucionales/formatos-institucionales.controller';

import { ClientesCatalogosModule } from './clientes/clientes-catalogos.module';
import { ClientesAltaModule } from './clientes/clientes-alta.module';
import { ClientesLecturaModule } from './clientes/clientes-lectura.module';
import { AgendaModule } from './agenda/agenda.module';
import { ContrasenaModule } from './contrasena/contrasena.module';
import { AvisosModule } from './avisos/avisos.module';
import { DocumentosClienteModule } from './documentos-cliente/documentos-cliente.module';
import { EtapasModule } from './etapas/etapas.module';
import { UsuariosRutaModule } from './usuarios-ruta/usuarios-ruta.module';
import { GestionAuxiliaresModule } from './gestion-auxiliares/gestion-auxiliares.module';
import { ClientesAuxiliaresModule } from './gestion-auxiliares/clientes-auxiliares.module';
import { GestionDocumentalModule } from './gestion-documental/gestion-documental.module';
import { AlmacenamientoDocumentosModule } from './almacenamiento-documentos/almacenamiento-documentos.module';
import { ProcesoFinalModule } from './proceso-final/proceso-final.module';
import { DiagnosticoListasModule } from './diagnosticos/diagnostico-listas.module';
import { CorreccionesEscrituraModule } from './tramites/correcciones-escritura.module';
import { ModalidadesModule } from './modalidades/modalidades.module';
import { DocumentosSubirModule } from './documentos-cliente/documentos-subir.module';
import { DiagnosticoPatrimonialModule } from './diagnosticos/diagnostico-patrimonial.module';
import { DiagnosticoAnalisisModule } from './diagnosticos/diagnostico-analisis.module';
import { DiagnosticoAvanceModule } from './diagnosticos/diagnostico-avance.module';
import { UnificacionNssModule } from './tramites/unificacion-nss.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { DiagnosticoPdfModule } from './diagnosticos/diagnostico-pdf.module';
import { DiagnosticoCabeceraModule } from './diagnosticos/diagnostico-cabecera.module';
import { CorreccionesLecturaModule } from './tramites/correcciones-lectura.module';
import { ServiciosComplementariosModule } from './servicios-complementarios/servicios-complementarios.module';
import { ClientesHistorialModule } from './clientes/clientes-historial.module';
import { ClientesPdfModule } from './clientes/clientes-pdf.module';
import { SesionModule } from './sesion/sesion.module';
import { ReportesModule } from './reportes/reportes.module';
import { DiagnosticoColeccionesModule } from './diagnosticos/diagnostico-colecciones.module';
import { SaludModule } from './salud/salud.module';

@Module({
  imports: [
    ClientesCatalogosModule,
    ClientesAltaModule,
    ClientesLecturaModule,
    AgendaModule,
    ContrasenaModule,
    AvisosModule,
    DocumentosClienteModule,
    EtapasModule,
    UsuariosRutaModule,
    GestionAuxiliaresModule,
    ClientesAuxiliaresModule,
    GestionDocumentalModule,
    AlmacenamientoDocumentosModule,
    DashboardModule,
    DiagnosticoPdfModule,
    DiagnosticoCabeceraModule,
    CorreccionesLecturaModule,
    ProcesoFinalModule,
    DiagnosticoListasModule,
    CorreccionesEscrituraModule,
    ModalidadesModule,
    DocumentosSubirModule,
    DiagnosticoPatrimonialModule,
    DiagnosticoAnalisisModule,
    DiagnosticoAvanceModule,
    UnificacionNssModule,
    ServiciosComplementariosModule,
    ClientesHistorialModule,
    ClientesPdfModule,
    SesionModule,
    ReportesModule,
    DiagnosticoColeccionesModule,
    SaludModule,
  ],
  providers: [
    FormatosInstitucionalesService,
  ],
  controllers: [
    FormatosInstitucionalesController,
  ],
})
export class GestionModule {}
