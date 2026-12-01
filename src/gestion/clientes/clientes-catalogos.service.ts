import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { clienteAccesible, exigirAsesor, exigirNoPausado, UsuarioClientes } from './acceso-cliente';
import { CatalogoClienteRespuesta, ClienteObjetivoEspecificoRespuesta } from './dto/catalogos-clientes-respuesta.dto';

const ORDEN_ID = { orderBy: { id: 'asc' } } as const;
const SELECT_CATALOGO = { id: true, nombre: true } as const;

@Injectable()
export class ClientesCatalogosService {
  constructor(private readonly prisma: PrismaService) {}

  // Catálogos del F0: la lista completa de la tabla, ordenada por id.
  listarRegimenes(): Promise<CatalogoClienteRespuesta[]> {
    return this.prisma.regimen_principal.findMany({ select: SELECT_CATALOGO, ...ORDEN_ID });
  }

  listarLeyesProbables(): Promise<CatalogoClienteRespuesta[]> {
    return this.prisma.ley_probable.findMany({ select: SELECT_CATALOGO, ...ORDEN_ID });
  }

  listarAfores(): Promise<CatalogoClienteRespuesta[]> {
    return this.prisma.afore.findMany({ select: SELECT_CATALOGO, ...ORDEN_ID });
  }

  listarObjetivosEspecificosInicial(): Promise<CatalogoClienteRespuesta[]> {
    return this.prisma.objetivo_especifico_inicial.findMany({ select: SELECT_CATALOGO, ...ORDEN_ID });
  }

  // Los objetivos específicos marcados en el F0 del cliente, ordenados por objetivo_id. Un cliente sin objetivos
  // responde lista vacía. Se pueden leer aunque el cliente esté pausado.
  async listarObjetivosEspecificos(usuario: UsuarioClientes, clienteId: string): Promise<ClienteObjetivoEspecificoRespuesta[]> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    return this.objetivosDe(cliente.id);
  }

  // Reemplaza el conjunto: borra e inserta en una sola transacción, así que si algún objetivo no existe (400) queda el
  // conjunto anterior. Solo el asesor dueño; un cliente pausado no se modifica (409).
  async reemplazarObjetivosEspecificos(
    usuario: UsuarioClientes,
    clienteId: string,
    objetivoIds: number[],
  ): Promise<ClienteObjetivoEspecificoRespuesta[]> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    try {
      await this.prisma.$transaction(async (tx) => {
        // Bloquea la fila del cliente: dos PUT simultáneos del mismo cliente se serializan (sin el bloqueo ambos
        // borrarían e insertarían a la vez y chocarían en la llave primaria).
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "clientes" WHERE "id" = ${cliente.id}::uuid FOR UPDATE`);
        await tx.cliente_objetivos_especificos.deleteMany({ where: { cliente_id: cliente.id } });
        await tx.cliente_objetivos_especificos.createMany({
          data: objetivoIds.map((objetivo_id) => ({ cliente_id: cliente.id, objetivo_id })),
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException('Algún objetivo específico no existe.');
      }
      throw error;
    }
    return this.objetivosDe(cliente.id);
  }

  private objetivosDe(clienteId: string): Promise<ClienteObjetivoEspecificoRespuesta[]> {
    return this.prisma.cliente_objetivos_especificos.findMany({
      where: { cliente_id: clienteId },
      select: { cliente_id: true, objetivo_id: true },
      orderBy: { objetivo_id: 'asc' },
    });
  }
}
