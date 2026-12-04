import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CatalogoF1Respuesta } from './dto/catalogo-respuesta.dto';

const SELECT = { id: true, nombre: true } as const;
const ORDEN = { id: 'asc' } as const;

// Los ocho catálogos del F1: la lista completa de cada tabla, ordenada por id.
@Injectable()
export class DiagnosticoCatalogosService {
  constructor(private readonly prisma: PrismaService) {}

  estrategiasRecomendadas(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.estrategia_recomendada_tipo.findMany({ select: SELECT, orderBy: ORDEN });
  }
  objetivosDiagnostico(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.objetivo_diagnostico.findMany({ select: SELECT, orderBy: ORDEN });
  }
  tiposInconsistencia(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.tipo_inconsistencia_detectada.findMany({ select: SELECT, orderBy: ORDEN });
  }
  tiposGestionRecuperacion(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.tipo_gestion_recuperacion.findMany({ select: SELECT, orderBy: ORDEN });
  }
  tiposEvidenciaRecuperacion(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.tipo_evidencia_recuperacion.findMany({ select: SELECT, orderBy: ORDEN });
  }
  objetivosModalidad10(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.objetivo_modalidad_10.findMany({ select: SELECT, orderBy: ORDEN });
  }
  objetivosModalidad40(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.objetivo_modalidad_40.findMany({ select: SELECT, orderBy: ORDEN });
  }
  documentosDiagnostico(): Promise<CatalogoF1Respuesta[]> {
    return this.prisma.tipo_documento_diagnostico.findMany({ select: SELECT, orderBy: ORDEN });
  }
}
