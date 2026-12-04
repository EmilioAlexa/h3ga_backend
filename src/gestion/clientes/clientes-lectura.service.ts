import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { ROL_ADMINISTRADOR, ROL_ASESOR, ROL_AUXILIAR } from '../avisos/alcance-clientes';
import { clienteAccesible, CLIENTE_PAUSADO, exigirAsesor, exigirNoPausado, UsuarioClientes } from './acceso-cliente';
import { MENSAJE_CURP_DUPLICADA } from './clientes-alta.service';
import { ActualizarClienteF0Dto } from './dto/actualizar-cliente-f0.dto';
import { ClienteF0Respuesta } from './dto/crear-cliente-f0.dto';

export const MENSAJE_SIN_NULOS = 'Los campos del F0 no admiten null.';

const textoAFecha = (texto: string): Date => new Date(`${texto}T00:00:00.000Z`);
const fechaATexto = (fecha: Date | null): string | null => (fecha ? fecha.toISOString().slice(0, 10) : null);

// Sin las columnas internas que el F0 no maneja (referidor por UUID y grupo principal): siguen en src/clientes.
const OCULTAS = { referido_por_cliente_id: true, grupo_principal_id: true } as const;

type FilaCliente = Prisma.clientesGetPayload<{ omit: typeof OCULTAS }>;
const aRespuesta = (fila: FilaCliente): ClienteF0Respuesta => ({
  ...fila,
  fecha_ingreso: fechaATexto(fila.fecha_ingreso),
  fecha_nacimiento: fechaATexto(fila.fecha_nacimiento),
});

// Clientes que el usuario puede ver (equivale a aplicarAlcanceClientes de Isaac):
//  - asesor: los suyos
//  - auxiliar administrativo: los que tienen una autorización ACTIVA en cliente_auxiliares
//  - administrador: todos
// Cualquier otro rol (incluido administrador financiero) o un usuario sin rol lanza ForbiddenException. Los clientes
// pausados cuentan: se listan y se leen con su estado.
function alcance(usuario: UsuarioClientes): Prisma.clientesWhereInput {
  switch (usuario.roles?.nombre) {
    case ROL_ASESOR:
      return { asesor_id: usuario.id };
    case ROL_AUXILIAR:
      return { cliente_auxiliares: { some: { auxiliar_id: usuario.id, activo: true } } };
    case ROL_ADMINISTRADOR:
      return {};
    default:
      throw new ForbiddenException('Tu rol no tiene acceso a los clientes');
  }
}

@Injectable()
export class ClientesLecturaService {
  constructor(private readonly prisma: PrismaService) {}

  // Arreglo plano (no paginado) con el alcance del rol, orden fecha_ingreso descendente (los sin fecha al final) y id.
  async listar(usuario: UsuarioClientes): Promise<ClienteF0Respuesta[]> {
    const filas = await this.prisma.clientes.findMany({
      where: alcance(usuario),
      omit: OCULTAS,
      orderBy: [{ fecha_ingreso: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    });
    return filas.map(aRespuesta);
  }

  // Expediente completo. 404 (mismo mensaje) si no existe, es de otro asesor, el auxiliar no está autorizado o el id no es
  // un UUID. Un cliente pausado se lee tal cual.
  async obtener(usuario: UsuarioClientes, clienteId: string): Promise<ClienteF0Respuesta> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const fila = await this.prisma.clientes.findUniqueOrThrow({ where: { id: cliente.id }, omit: OCULTAS });
    return aRespuesta(fila);
  }

  // Solo el asesor dueño modifica; el cliente pausado no se modifica (409). Los campos son opcionales (un cuerpo vacío no
  // cambia nada). Una CURP ya registrada en otro cliente responde 409 con el mismo bloqueo del alta
  // (pg_advisory_xact_lock + consulta previa en la transacción). La fila se bloquea para que una pausa concurrente no se
  // cuele entre la validación y el UPDATE. No se toca asesor_id ni nada fuera de la tabla clientes.
  async actualizar(usuario: UsuarioClientes, clienteId: string, dto: ActualizarClienteF0Dto): Promise<ClienteF0Respuesta> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const campos = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) as Record<string, unknown>;
    if (Object.values(campos).some((v) => v === null)) throw new BadRequestException(MENSAJE_SIN_NULOS);
    if (Object.keys(campos).length === 0) return this.obtener(usuario, clienteId);

    const { fecha_ingreso, fecha_nacimiento, ...resto } = dto;
    const data: Prisma.clientesUncheckedUpdateInput = {
      ...resto,
      ...(fecha_ingreso !== undefined ? { fecha_ingreso: textoAFecha(fecha_ingreso) } : {}),
      ...(fecha_nacimiento !== undefined ? { fecha_nacimiento: textoAFecha(fecha_nacimiento) } : {}),
    };
    try {
      const fila = await this.prisma.$transaction(async (tx) => {
        const [actual] = await tx.$queryRaw<{ pausado: boolean }[]>(
          Prisma.sql`SELECT "pausado" FROM "clientes" WHERE "id" = ${cliente.id}::uuid FOR UPDATE`,
        );
        if (!actual) throw new ConflictException('El cliente ya no existe.');
        if (actual.pausado) throw new ConflictException(CLIENTE_PAUSADO);
        if (dto.curp) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dto.curp}))`;
          const repetido = await tx.clientes.findFirst({
            where: { curp: { equals: dto.curp, mode: 'insensitive' }, id: { not: cliente.id } },
            select: { id: true },
          });
          if (repetido) throw new ConflictException(MENSAJE_CURP_DUPLICADA);
        }
        return tx.clientes.update({ where: { id: cliente.id }, data, omit: OCULTAS });
      });
      return aRespuesta(fila);
    } catch (error) {
      // P2003: llave foránea (régimen, ley probable o AFORE que no existen).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException('El régimen, la ley probable o la AFORE indicados no existen.');
      }
      throw error;
    }
  }
}
