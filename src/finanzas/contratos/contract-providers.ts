import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { canonicalHash } from './contract-correction-plan';
import {
  ContractActor,
  followupConflict,
  requireContractRole,
} from './contract-followup';
import {
  CreateProveedorApdDto,
  UpdateProveedorApdDto,
} from './dto/update-seguimiento-contrato.dto';
const select = {
  id: true,
  nombre: true,
  descripcion: true,
  activo: true,
} as const;
const output = (row: any) => ({ ...row, version: canonicalHash(row) });
export class ContractProviders {
  constructor(private readonly db: PrismaService) {}
  async list(user: ContractActor) {
    requireContractRole(user, true);
    return {
      data: (
        await this.db.proveedores.findMany({
          select,
          orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
        })
      ).map(output),
    };
  }
  private name(value: string) {
    if (typeof value !== 'string' || !value.trim())
      throw new BadRequestException('Indica el nombre del proveedor.');
    return value.trim();
  }
  private async unique(
    tx: Prisma.TransactionClient,
    name: string,
    id?: number,
  ) {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'contratos:proveedor:' + name.toLowerCase()},0))`,
    );
    const existing = await tx.proveedores.findFirst({
      where: {
        nombre: { equals: name, mode: 'insensitive' },
        ...(id ? { id: { not: id } } : {}),
      },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException('Ya existe un proveedor con ese nombre.');
  }
  async create(dto: CreateProveedorApdDto, user: ContractActor) {
    requireContractRole(user, true);
    const name = this.name(dto.nombre);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.unique(tx, name);
        return output(
          await tx.proveedores.create({
            data: {
              nombre: name,
              descripcion: dto.descripcion?.trim() ?? null,
              activo: dto.activo ?? true,
            },
            select,
          }),
        );
      });
    } catch (error) {
      followupConflict(error);
    }
  }
  async update(id: number, dto: UpdateProveedorApdDto, user: ContractActor) {
    requireContractRole(user, true);
    if (!Number.isInteger(id) || id < 1 || id > 32767)
      throw new BadRequestException('Identificador de proveedor inválido.');
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM public.proveedores WHERE id=${id}::smallint FOR UPDATE`,
        );
        const row = await tx.proveedores.findUnique({ where: { id }, select });
        if (!row) throw new NotFoundException('Proveedor no encontrado.');
        if (dto.version !== canonicalHash(row))
          throw new ConflictException(
            'El proveedor cambió; vuelve a abrir su edición.',
          );
        const data: Record<string, unknown> = {};
        if (dto.nombre !== undefined) {
          data.nombre = this.name(dto.nombre);
          await this.unique(tx, data.nombre as string, id);
        }
        if (dto.descripcion !== undefined)
          data.descripcion = dto.descripcion?.trim() ?? null;
        if (dto.activo !== undefined) data.activo = dto.activo;
        if (!Object.keys(data).length)
          throw new BadRequestException('No hay cambios del proveedor.');
        return output(
          await tx.proveedores.update({ where: { id }, data, select }),
        );
      });
    } catch (error) {
      followupConflict(error);
    }
  }
}
