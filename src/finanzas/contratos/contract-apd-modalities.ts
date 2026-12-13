import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  ContractActor,
  followupConflict,
  requireContractRole,
} from './contract-followup';
import { canonicalHash } from './contract-correction-plan';
import { ContractCorrectionAudit } from './contract-correction-audit';
import {
  CreateApdModalityDto,
  UpdateApdModalityDto,
} from './dto/apd-modalities.dto';
const select = {
  id: true,
  nombre: true,
  descripcion: true,
  activo: true,
} as const;
type Row = {
  id: number;
  nombre: string;
  descripcion: string | null;
  activo: boolean;
};
type Db = PrismaService | Prisma.TransactionClient;
const output = (row: Row, protectedName: boolean) => ({
  ...row,
  version: canonicalHash(row),
  nombre_editable: !protectedName,
});

/** APD catalog only. Does not change the provider catalog or financial rules. */
export class ContractApdModalities {
  constructor(private readonly db: PrismaService) {}
  private async used(db: Db, id?: number) {
    const rows = await db.$queryRaw<{ id: number }[]>(Prisma.sql`
   SELECT m.id FROM public.modalidades_apd m WHERE
    ${id === undefined ? Prisma.sql`TRUE` : Prisma.sql`m.id=${id}::smallint`} AND
    (EXISTS(SELECT 1 FROM public.seguimiento_apd s WHERE s.modalidad_apd_id=m.id)
     OR EXISTS(SELECT 1 FROM public.historial_correcciones_contrato h
      WHERE h.cambios->'seguimiento_apd.modalidad_apd_id'->>'anterior'=m.id::text
         OR h.cambios->'seguimiento_apd.modalidad_apd_id'->>'nuevo'=m.id::text))`);
    return new Set(rows.map((r) => r.id));
  }
  private name(value: string) {
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      Array.from(value.trim()).length > 50
    )
      throw new BadRequestException(
        'Indica un nombre de modalidad de hasta 50 caracteres.',
      );
    return value.trim();
  }
  private async unique(
    tx: Prisma.TransactionClient,
    name: string,
    id?: number,
  ) {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'contratos:modalidad-apd:' + name.toLowerCase()},0))`,
    );
    const existing = await tx.modalidades_apd.findFirst({
      where: {
        nombre: { equals: name, mode: 'insensitive' },
        ...(id === undefined ? {} : { id: { not: id } }),
      },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException(
        'Ya existe una modalidad APD con ese nombre.',
      );
  }
  async list(user: ContractActor) {
    requireContractRole(user, true);
    const rows = await this.db.modalidades_apd.findMany({
      select,
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
    });
    const ready = await new ContractCorrectionAudit(this.db).available();
    const used = ready
      ? await this.used(this.db)
      : new Set(rows.map((r) => r.id));
    return { data: rows.map((row) => output(row, used.has(row.id))) };
  }
  async create(dto: CreateApdModalityDto, user: ContractActor) {
    requireContractRole(user, true);
    const name = this.name(dto.nombre);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.unique(tx, name);
        return output(
          await tx.modalidades_apd.create({
            data: {
              nombre: name,
              descripcion: dto.descripcion?.trim() ?? null,
              activo: true,
            },
            select,
          }),
          false,
        );
      });
    } catch (error) {
      followupConflict(error);
    }
  }
  async update(id: number, dto: UpdateApdModalityDto, user: ContractActor) {
    requireContractRole(user, true);
    if (!Number.isInteger(id) || id < 1 || id > 32767)
      throw new BadRequestException('Identificador de modalidad APD inválido.');
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM public.modalidades_apd WHERE id=${id}::smallint FOR UPDATE`,
        );
        const row = await tx.modalidades_apd.findUnique({
          where: { id },
          select,
        });
        if (!row) throw new NotFoundException('Modalidad APD no encontrada.');
        if (dto.version !== canonicalHash(row))
          throw new ConflictException(
            'La modalidad cambió; vuelve a abrir su edición.',
          );
        const ready = await new ContractCorrectionAudit(tx).available();
        const protectedName = !ready || (await this.used(tx, id)).has(id);
        const data: Prisma.modalidades_apdUpdateInput = {};
        if (dto.nombre !== undefined) {
          const name = this.name(dto.nombre);
          if (name !== row.nombre) {
            if (!ready)
              throw new ServiceUnavailableException(
                'No se puede comprobar el historial de esta modalidad para cambiar su nombre.',
              );
            if (protectedName)
              throw new ConflictException(
                'El nombre está protegido porque la modalidad ya fue utilizada. Puedes desactivarla y registrar una nueva definición.',
              );
            await this.unique(tx, name, id);
            data.nombre = name;
          }
        }
        if (dto.descripcion !== undefined)
          data.descripcion = dto.descripcion?.trim() ?? null;
        if (dto.activo !== undefined) data.activo = dto.activo;
        if (!Object.keys(data).length)
          throw new BadRequestException('No hay cambios de la modalidad.');
        return output(
          await tx.modalidades_apd.update({ where: { id }, data, select }),
          protectedName,
        );
      });
    } catch (error) {
      followupConflict(error);
    }
  }
}
