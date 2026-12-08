import type { PrismaClient } from '../../generated/prisma/client';
import { UsuarioBuscado, UsuariosLookup } from './mapa-asesores';
import {
  ClienteExistente,
  ClientesLectura,
  IdentificadoresBuscados,
} from './simulacro';

// Lectura de clientes existentes para el simulacro. Solo consulta (findMany) y lo hace dentro de una
// transacción READ ONLY de PostgreSQL: aunque alguien añadiera por error una escritura aquí, la base la
// rechazaría.
const LOTE = 500;

const trozos = <T>(lista: T[]): T[][] => {
  const salida: T[][] = [];
  for (let i = 0; i < lista.length; i += LOTE)
    salida.push(lista.slice(i, i + LOTE));
  return salida;
};

export class ClientesLecturaPrisma implements ClientesLectura {
  constructor(private readonly db: Pick<PrismaClient, '$transaction'>) {}

  async buscarPorIdentificadores(
    ids: IdentificadoresBuscados,
  ): Promise<ClienteExistente[]> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const encontrados = new Map<string, ClienteExistente>();
      const lotes = [
        ...trozos(ids.curps).map((curp) => ({ curp: { in: curp } })),
        ...trozos(ids.rfcs).map((rfc) => ({ rfc: { in: rfc } })),
        ...trozos(ids.nss).map((nss) => ({ nss: { in: nss } })),
      ];
      for (const where of lotes) {
        const filas = await tx.clientes.findMany({
          where,
          select: {
            id: true,
            curp: true,
            rfc: true,
            nss: true,
            nombre: true,
            apellido_paterno: true,
            apellido_materno: true,
            referido_por: true,
            telefono: true,
            correo_electronico: true,
            asesor_id: true,
            fecha_ingreso: true,
            fecha_nacimiento: true,
            estado_civil: true,
            dependientes_economicos: true,
            semanas_imss_reconocidas: true,
            semanas_a_recuperar: true,
            tiene_issste: true,
            requiere_contadora: true,
            sexo: true,
            observaciones_generales: true,
            regimen_principal: { select: { nombre: true } },
            ley_probable: { select: { nombre: true } },
            afore: { select: { nombre: true } },
          },
        });
        for (const c of filas) {
          encontrados.set(c.id, {
            id: c.id,
            curp: c.curp,
            rfc: c.rfc,
            nss: c.nss,
            nombre: c.nombre,
            apellidoPaterno: c.apellido_paterno,
            apellidoMaterno: c.apellido_materno,
            referidoPor: c.referido_por,
            telefono: c.telefono,
            correoElectronico: c.correo_electronico,
            asesorId: c.asesor_id,
            fechaIngreso: c.fecha_ingreso,
            fechaNacimiento: c.fecha_nacimiento,
            estadoCivil: c.estado_civil,
            dependientesEconomicos: c.dependientes_economicos,
            regimen: c.regimen_principal?.nombre ?? null,
            leyProbable: c.ley_probable?.nombre ?? null,
            afore: c.afore?.nombre ?? null,
            semanasImssReconocidas: c.semanas_imss_reconocidas,
            semanasARecuperar: c.semanas_a_recuperar,
            tieneIssste: c.tiene_issste,
            requiereContadora: c.requiere_contadora,
            sexo: c.sexo,
            observacionesGenerales: c.observaciones_generales,
          });
        }
      }
      return [...encontrados.values()];
    });
  }
}

// Búsqueda de un usuario por correo (para resolver al asesor del Excel), también de solo lectura.
export class UsuariosLecturaPrisma implements UsuariosLookup {
  constructor(private readonly db: Pick<PrismaClient, '$transaction'>) {}

  async buscarPorCorreo(correo: string): Promise<UsuarioBuscado | null> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const u = await tx.usuarios.findFirst({
        where: { correo_electronico: { equals: correo, mode: 'insensitive' } },
        select: {
          id: true,
          activo: true,
          roles: { select: { nombre: true } },
        },
      });
      return u ? { id: u.id, activo: u.activo, rol: u.roles.nombre } : null;
    });
  }
}
