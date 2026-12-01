import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { clienteAccesible, exigirAsesor, exigirNoPausado, UsuarioClientes } from './acceso-cliente';
import { GuardarHistorialLaboralDto, HistorialLaboralRespuesta } from './dto/historial-laboral.dto';
import { GuardarInformacionIsssteDto, InformacionIsssteRespuesta } from './dto/informacion-issste.dto';

const MENSAJE_SIN_HISTORIAL = 'Primero registra el historial laboral del cliente.';
const MENSAJE_ID_AJENO = 'El id enviado ya pertenece a otra información ISSSTE.';

// Los NUMERIC de la base salen como Decimal de Prisma; la API los expone como número (igual que el backend de Isaac).
const aNumero = (valor: Prisma.Decimal | null): number | null => (valor === null ? null : valor.toNumber());

type FilaHistorial = Omit<HistorialLaboralRespuesta, 'salario_promedio'> & { salario_promedio: Prisma.Decimal | null };
type FilaIssste = Omit<InformacionIsssteRespuesta, 'anios_laborados'> & { anios_laborados: Prisma.Decimal | null };

const aHistorial = (f: FilaHistorial): HistorialLaboralRespuesta => ({ ...f, salario_promedio: aNumero(f.salario_promedio) });
const aIssste = (f: FilaIssste): InformacionIsssteRespuesta => ({ ...f, anios_laborados: aNumero(f.anios_laborados) });

@Injectable()
export class HistorialLaboralService {
  constructor(private readonly prisma: PrismaService) {}

  // Un cliente que aún no tiene historial laboral responde vacío (null), no un error. Se puede leer aunque el cliente
  // esté pausado.
  async obtenerHistorialLaboral(usuario: UsuarioClientes, clienteId: string): Promise<HistorialLaboralRespuesta | null> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const fila = await this.prisma.historial_laboral.findUnique({ where: { cliente_id: cliente.id } });
    return fila ? aHistorial(fila) : null;
  }

  // historial_laboral.cliente_id es UNIQUE: PUT es un upsert nativo (INSERT ... ON CONFLICT), así que dos PUT, aun
  // simultáneos, dejan un solo registro. Solo el asesor dueño; un cliente pausado no se modifica (409).
  async guardarHistorialLaboral(usuario: UsuarioClientes, clienteId: string, dto: GuardarHistorialLaboralDto): Promise<HistorialLaboralRespuesta> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const datos = {
      semanas_issste: dto.semanas_issste,
      salario_promedio: dto.salario_promedio,
      ultimo_patron: dto.ultimo_patron,
      vigencia_derechos: dto.vigencia_derechos,
      activo: dto.activo ?? true,
    };
    const fila = await this.prisma.historial_laboral.upsert({
      where: { cliente_id: cliente.id },
      create: { cliente_id: cliente.id, ...datos },
      update: datos,
    });
    return aHistorial(fila);
  }

  // La información ISSSTE cuelga del historial laboral: sin historial o sin información responde vacío (null).
  async obtenerInformacionIssste(usuario: UsuarioClientes, clienteId: string): Promise<InformacionIsssteRespuesta | null> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const historial = await this.prisma.historial_laboral.findUnique({ where: { cliente_id: cliente.id }, select: { id: true } });
    if (!historial) return null;
    const fila = await this.prisma.informacion_issste.findUnique({ where: { historial_laboral_id: historial.id } });
    return fila ? aIssste(fila) : null;
  }

  // historial_laboral_id es UNIQUE: PUT es un upsert nativo. Si la fila ya existe se conserva su id (el id del cuerpo solo
  // se usa al crear) y los campos no enviados se limpian; así dos PUT, aun simultáneos, dejan una sola fila. Sin
  // historial laboral responde 409. Un id que ya es de otra fila responde 409 (no 500).
  async guardarInformacionIssste(usuario: UsuarioClientes, clienteId: string, dto: GuardarInformacionIsssteDto): Promise<InformacionIsssteRespuesta> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const historial = await this.prisma.historial_laboral.findUnique({ where: { cliente_id: cliente.id }, select: { id: true } });
    if (!historial) throw new ConflictException(MENSAJE_SIN_HISTORIAL);
    const datos = {
      nss_issste: dto.nss_issste,
      regimen_pensionario: dto.regimen_pensionario,
      anios_laborados: dto.anios_laborados ?? null,
      activo: dto.activo ?? true,
    };
    try {
      const fila = await this.prisma.informacion_issste.upsert({
        where: { historial_laboral_id: historial.id },
        create: { id: dto.id ?? randomUUID(), historial_laboral_id: historial.id, ...datos },
        update: datos,
      });
      return aIssste(fila);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(MENSAJE_ID_AJENO);
      }
      throw error;
    }
  }
}
