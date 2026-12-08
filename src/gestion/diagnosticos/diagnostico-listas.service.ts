import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesorF1 } from './acceso-asesor';
import { COLUMNAS_PERMITIDAS, DefLista, Dueno, ENUMS_PERMITIDOS, identificador, LISTAS_F1, TABLAS_PERMITIDAS, validarElementos, Valor } from './listas-f1';

export const MENSAJE_SIN_DUENO: Record<Dueno, string> = {
  diagnostico: 'Primero crea el diagnóstico especializado (F1).',
  recuperacion: 'Primero registra el análisis de recuperación de semanas.',
  retroactivo: 'Primero registra el análisis de Modalidad 40 con pago retroactivo.',
};
export const LLAVE_FORANEA = 'Algún elemento indicado no existe en el catálogo.';
export const LISTA_CAMBIO = 'La lista cambió mientras se guardaba; vuelve a intentarlo.';

// Código de PostgreSQL de un error de una consulta cruda: según la versión viene en meta.code o dentro del error del adaptador.
function codigoPostgres(meta: unknown): string {
  const m = meta as { code?: string; driverAdapterError?: { cause?: { originalCode?: string } } } | undefined;
  return String(m?.code ?? m?.driverAdapterError?.cause?.originalCode ?? '');
}

type Db = Pick<PrismaService, '$queryRaw' | 'diagnostico_especializado' | 'analisis_recuperacion_semanas' | 'analisis_modalidad40_retroactivo'>;

@Injectable()
export class DiagnosticoListasService {
  constructor(private readonly prisma: PrismaService) {}

  // Id del dueño de la lista (diagnóstico, análisis de recuperación o de retroactivo) o null si aún no existe, con Prisma tipado.
  private async duenoDeLista(db: Db, clienteId: string, dueno: Dueno): Promise<string | null> {
    const dondeDiagnostico = { cliente_id: clienteId };
    const fila =
      dueno === 'diagnostico'
        ? await db.diagnostico_especializado.findUnique({ where: dondeDiagnostico, select: { id: true } })
        : dueno === 'recuperacion'
          ? await db.analisis_recuperacion_semanas.findFirst({ where: { diagnostico_especializado: dondeDiagnostico }, select: { id: true } })
          : await db.analisis_modalidad40_retroactivo.findFirst({ where: { diagnostico_especializado: dondeDiagnostico }, select: { id: true } });
    return fila?.id ?? null;
  }

  // Bloqueo de la fila del dueño (SQL controlado: Prisma no tiene FOR UPDATE; el id va como parámetro y las tres consultas son
  // fijas) para que dos PUT simultáneos de listas del mismo dueño se serialicen.
  private async bloquearDueno(tx: Prisma.TransactionClient, dueno: Dueno, duenoId: string): Promise<void> {
    const consultas: Record<Dueno, Prisma.Sql> = {
      diagnostico: Prisma.sql`SELECT id FROM diagnostico_especializado WHERE id = ${duenoId}::uuid FOR UPDATE`,
      recuperacion: Prisma.sql`SELECT id FROM analisis_recuperacion_semanas WHERE id = ${duenoId}::uuid FOR UPDATE`,
      retroactivo: Prisma.sql`SELECT id FROM analisis_modalidad40_retroactivo WHERE id = ${duenoId}::uuid FOR UPDATE`,
    };
    await tx.$queryRaw(consultas[dueno]);
  }

  // Filas de la lista del dueño: por la columna del catálogo o, sin catálogo, en el orden de captura (orden_captura, que guarda el orden
  // de inserción aunque se borren filas; ctid no lo garantiza). Los identificadores salen de la lista blanca; el id del dueño es un
  // parámetro. Las listas sin catálogo piden sus columnas una por una para no devolver orden_captura (interna).
  private filas(db: Pick<PrismaService, '$queryRaw'>, def: DefLista, duenoId: string): Promise<Record<string, unknown>[]> {
    const tabla = Prisma.raw(identificador(def.tabla, TABLAS_PERMITIDAS));
    const columnaDueno = Prisma.raw(identificador(def.columnaDueno, COLUMNAS_PERMITIDAS));
    const orden = Prisma.raw(def.columnaCatalogo ? identificador(def.columnaCatalogo, COLUMNAS_PERMITIDAS) : 'orden_captura');
    const columnas = def.columnaCatalogo
      ? Prisma.raw('*')
      : Prisma.raw(['id', def.columnaDueno, ...def.campos.map((c) => c.nombre)].map((c) => identificador(c, COLUMNAS_PERMITIDAS)).join(', '));
    return db.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT ${columnas} FROM ${tabla} WHERE ${columnaDueno} = ${duenoId}::uuid ORDER BY ${orden}`);
  }

  // GET: sin el dueño todavía responde []. Un cliente pausado se lee.
  async leer(usuario: UsuarioClientes, clienteId: string, clave: string): Promise<Record<string, unknown>[]> {
    const def = LISTAS_F1[clave];
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    const duenoId = await this.duenoDeLista(this.prisma, cliente.id, def.dueno);
    return duenoId ? this.filas(this.prisma, def, duenoId) : [];
  }

  // PUT: reemplaza la lista completa en una transacción (borra e inserta). Primero se valida el cuerpo (400), después el acceso del
  // asesor y que el cliente no esté pausado (409); sin el dueño, 409 diciendo qué falta.
  async reemplazar(usuario: UsuarioClientes, clienteId: string, clave: string, items: unknown): Promise<Record<string, unknown>[]> {
    const def = LISTAS_F1[clave];
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const elementos = validarElementos(def, items);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const filaCliente = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${cliente.id}::uuid FOR UPDATE`);
        if (filaCliente.length === 0) throw new NotFoundException('Cliente no encontrado.');
        exigirNoPausado(filaCliente[0]);
        const duenoId = await this.duenoDeLista(tx, cliente.id, def.dueno);
        if (!duenoId) throw new ConflictException(MENSAJE_SIN_DUENO[def.dueno]);
        await this.bloquearDueno(tx, def.dueno, duenoId);
        const tabla = Prisma.raw(identificador(def.tabla, TABLAS_PERMITIDAS));
        const columnaDueno = Prisma.raw(identificador(def.columnaDueno, COLUMNAS_PERMITIDAS));
        await tx.$executeRaw(Prisma.sql`DELETE FROM ${tabla} WHERE ${columnaDueno} = ${duenoId}::uuid`);
        for (const valores of elementos) await this.insertar(tx, def, duenoId, valores);
        return this.filas(tx, def, duenoId);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        const pg = error.code === 'P2010' ? codigoPostgres(error.meta) : '';
        if (error.code === 'P2003' || pg === '23503') throw new BadRequestException(LLAVE_FORANEA);
        if (pg === '23505') throw new ConflictException(LISTA_CAMBIO);
        if (['22021', '22P02', '22003', '23502', '23514'].includes(pg)) throw new BadRequestException('Algún texto enviado contiene caracteres no válidos.');
      }
      throw error;
    }
  }

  // INSERT de un elemento: columnas y tipos de la lista blanca, valores como parámetros (los enumerados, casteados a su tipo).
  private async insertar(tx: Prisma.TransactionClient, def: DefLista, duenoId: string, valores: Record<string, Valor>): Promise<void> {
    const tabla = Prisma.raw(identificador(def.tabla, TABLAS_PERMITIDAS));
    const columnas: Prisma.Sql[] = [Prisma.raw(identificador(def.columnaDueno, COLUMNAS_PERMITIDAS))];
    const parametros: Prisma.Sql[] = [Prisma.sql`${duenoId}::uuid`];
    for (const [nombre, valor] of Object.entries(valores)) {
      columnas.push(Prisma.raw(identificador(nombre, COLUMNAS_PERMITIDAS)));
      const tipoEnum = def.campos.find((c) => c.nombre === nombre)?.tipoEnum;
      parametros.push(tipoEnum ? Prisma.sql`${valor}::${Prisma.raw(identificador(tipoEnum, ENUMS_PERMITIDOS))}` : Prisma.sql`${valor}`);
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO ${tabla} (${Prisma.join(columnas)}) VALUES (${Prisma.join(parametros)})`);
  }
}
