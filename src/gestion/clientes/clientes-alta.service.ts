import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { fechaLocal, Reloj } from '../../common/fechas';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { EtapasService } from '../etapas/etapas.service';
import { exigirAsesor, UsuarioClientes } from './acceso-cliente';
import { ClienteF0Respuesta, CrearClienteF0Dto } from './dto/crear-cliente-f0.dto';

export const MENSAJE_CURP_DUPLICADA = 'Ya existe un cliente con esa CURP.';
export const MENSAJE_CATALOGO_INEXISTENTE = 'El régimen, la ley probable o la AFORE indicados no existen.';

// Opciones internas de `crear`: solo las usa código del servidor (la importación desde Excel). No hay forma de fijarlas
// por HTTP. Con `tx`, trabaja dentro de esa transacción en vez de abrir otra (el llamador confirma o revierte); con
// `asesorId`, ese usuario es el asesor y no el del token (y no se exige el rol de asesor al usuario).
export interface CrearClienteInterno {
  tx?: Prisma.TransactionClient;
  asesorId?: string;
}

const textoAFecha = (texto: string): Date => new Date(`${texto}T00:00:00.000Z`);
const fechaATexto = (fecha: Date | null): string | null => (fecha ? fecha.toISOString().slice(0, 10) : null);

@Injectable()
export class ClientesAltaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly etapas: EtapasService,
    private readonly reloj: Reloj,
  ) {}

  // Alta del F0 (ruta bajo /api/ruta/clientes: la ruta POST /api/clientes de Emilio no cambia). asesor_id sale siempre del
  // token (el del cuerpo se ignora). En UNA transacción: bloqueo por CURP, verificación de duplicado, INSERT del cliente y
  // sus 16 etapas en "Por iniciar" (asegurarEtapasDeCliente con la misma transacción); si algo falla no queda ni el cliente
  // ni sus etapas. Una CURP ya registrada responde 409; un régimen, ley probable o AFORE inexistentes responden 400.
  // fecha_ingreso, si falta, es la de hoy en Cancún.
  async crear(usuario: UsuarioClientes, dto: CrearClienteF0Dto, interno: CrearClienteInterno = {}): Promise<ClienteF0Respuesta> {
    if (!interno.asesorId) exigirAsesor(usuario);
    const asesorId = interno.asesorId ?? usuario.id;
    const fechaIngreso = dto.fecha_ingreso ?? fechaLocal(this.reloj.ahora());
    // Un asesor_id que venga en el cuerpo se descarta (no es una columna editable por HTTP).
    const { asesor_id: _ignorado, fecha_ingreso: _fecha, ...campos } = dto;

    const trabajo = async (tx: Prisma.TransactionClient): Promise<ClienteF0Respuesta> => {
      if (campos.curp) {
        // Sin UNIQUE en clientes.curp: el bloqueo (que se libera al terminar la transacción) serializa las altas con la misma
        // CURP, y la consulta previa, ya con el bloqueo, ve lo que confirmó la alta anterior.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${campos.curp}))`;
        const repetido = await tx.clientes.findFirst({ where: { curp: { equals: campos.curp, mode: 'insensitive' } }, select: { id: true } });
        if (repetido) throw new ConflictException(MENSAJE_CURP_DUPLICADA);
      }
      const fila = await tx.clientes.create({
        data: { ...campos, fecha_nacimiento: textoAFecha(campos.fecha_nacimiento), fecha_ingreso: textoAFecha(fechaIngreso), asesor_id: asesorId },
        omit: { referido_por_cliente_id: true, grupo_principal_id: true },
      });
      await this.etapas.asegurarEtapasDeCliente(fila.id, tx);
      return { ...fila, fecha_ingreso: fechaATexto(fila.fecha_ingreso), fecha_nacimiento: fechaATexto(fila.fecha_nacimiento) };
    };

    try {
      return await (interno.tx ? trabajo(interno.tx) : this.prisma.$transaction(trabajo));
    } catch (error) {
      // P2003: llave foránea (régimen, ley probable o AFORE que no existen).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException(MENSAJE_CATALOGO_INEXISTENTE);
      }
      throw error;
    }
  }
}
