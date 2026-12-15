import { Injectable, NotFoundException } from '@nestjs/common';
import { fechaLocal } from '../../../common/fechas';
import { PrismaService } from '../../../database/prisma.service';
import { clienteAccesible, UsuarioClientes } from '../acceso-cliente';
import { dibujarF0 } from './f0-dibujo';
import { construirModeloF0 } from './f0-modelo';

// AAAA-MM-DD de una columna DATE (Prisma la entrega como medianoche UTC).
const aFecha = (fecha: Date | null): string | null => (fecha ? fecha.toISOString().slice(0, 10) : null);

// Genera el formato F0 (Diagnóstico Inicial) de un cliente con el diseño del formato oficial
// ("F0. Diagnóstico Inicial VF2"): ver f0-modelo.ts (qué se imprime en cada campo) y f0-dibujo.ts (cómo).
// Lecturas con Prisma tipado; el PDF se dibuja con pdfkit en el servidor.
@Injectable()
export class F0PdfService {
  constructor(private readonly prisma: PrismaService) {}

  // Valida el acceso por rol (asesor dueño, auxiliar autorizado, administrador; otro rol 403; ajeno o inexistente 404)
  // y genera el PDF.
  async generarParaUsuario(usuario: UsuarioClientes, clienteId: string): Promise<Buffer> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    return this.generar(cliente.id);
  }

  async generar(clienteId: string): Promise<Buffer> {
    const cliente = await this.prisma.clientes.findUnique({
      where: { id: clienteId },
      include: {
        ley_probable: { select: { nombre: true } },
        afore: { select: { nombre: true } },
        usuarios: { select: { nombre: true, apellido_paterno: true } },
        historial_laboral: true,
        cliente_objetivos_especificos: { select: { objetivo_id: true } },
        documentos_clientes: { where: { eliminado_en: null }, select: { estatus: true, numero_referencia: true, tipo_documento: { select: { nombre: true } } } },
        correcciones_cliente: {
          select: { observaciones: true, tiempo_promedio: true, tipo_correccion: { select: { nombre: true } } },
          orderBy: [{ tipo_correccion_id: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!cliente) throw new NotFoundException('Cliente no encontrado.');
    const catalogoObjetivos = await this.prisma.objetivo_especifico_inicial.findMany({
      select: { id: true, nombre: true },
      orderBy: { id: 'asc' },
    });

    const historial = cliente.historial_laboral;
    return dibujarF0(
      construirModeloF0({
        hoy: fechaLocal(new Date()),
        cliente: {
          ...cliente,
          fecha_ingreso: aFecha(cliente.fecha_ingreso),
          fecha_nacimiento: aFecha(cliente.fecha_nacimiento),
        },
        leyProbable: cliente.ley_probable?.nombre ?? null,
        afore: cliente.afore?.nombre ?? null,
        asesor: cliente.usuarios ? `${cliente.usuarios.nombre} ${cliente.usuarios.apellido_paterno}` : null,
        historial: historial && {
          semanas_issste: historial.semanas_issste,
          salario_promedio: historial.salario_promedio?.toNumber() ?? null,
          ultimo_patron: historial.ultimo_patron,
          vigencia_derechos: historial.vigencia_derechos,
        },
        catalogoObjetivos,
        objetivosMarcados: cliente.cliente_objetivos_especificos.map((m) => m.objetivo_id),
        // Un documento sin estatus se trata como "por confirmar" (entregado, pendiente de confirmar).
        documentos: cliente.documentos_clientes.map((d) => ({
          tipo: d.tipo_documento.nombre,
          estatus: d.estatus ?? 'por_confirmar',
          numero_referencia: d.numero_referencia,
        })),
        correcciones: cliente.correcciones_cliente.map((c) => ({
          tipo: c.tipo_correccion.nombre,
          observaciones: c.observaciones,
          tiempo_promedio: c.tiempo_promedio,
        })),
      }),
    );
  }
}
