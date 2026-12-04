import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesor } from './acceso-asesor';
import { AgregarNssSecundarioDto, GuardarUnificacionNssDto, NssSecundarioRespuesta, UnificacionNssRespuesta } from './dto/unificacion-nss.dto';

export const TIPO_UNIFICACION_NSS = 'Unificación de NSS (Duplicidad / Multiplicidad)';
export const CORRECCION_NO_ENCONTRADA = 'Corrección no encontrada.';
export const SIN_DETALLE = 'La corrección no tiene detalle de unificación de NSS.';
export const NO_ES_UNIFICACION = 'La corrección indicada no es una unificación de NSS.';
export const PRIMERO_EL_DETALLE = 'Registra primero la unificación de NSS (NSS principal).';
export const PRINCIPAL_ES_SECUNDARIO = 'El NSS principal no puede ser uno de los secundarios.';
export const SECUNDARIO_ES_PRINCIPAL = 'El NSS secundario no puede ser igual al principal.';
export const SECUNDARIO_REPETIDO = 'Ese NSS secundario ya está registrado.';

const SELECT_DETALLE = { id: true, correccion_id: true, nss_principal_elegido: true, criterio_seleccion: true, etapa_institucional_actual: true } as const;
const SELECT_SECUNDARIO = { id: true, unificacion_id: true, nss: true, observaciones: true } as const;

@Injectable()
export class UnificacionNssService {
  constructor(private readonly prisma: PrismaService) {}

  // F3: el detalle de la unificación. 404 si la corrección no es del cliente o aún no tiene detalle. Un cliente pausado se lee.
  async obtener(usuario: UsuarioClientes, clienteId: string, correccionId: string): Promise<UnificacionNssRespuesta> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    await this.correccionDelCliente(this.prisma, cliente.id, correccionId);
    const detalle = await this.prisma.unificacion_nss_detalle.findUnique({ where: { correccion_id: correccionId }, select: SELECT_DETALLE });
    if (!detalle) throw new NotFoundException(SIN_DETALLE);
    return detalle;
  }

  // F3: PUT idempotente (un detalle por corrección, que reemplaza al anterior). Solo aplica a correcciones de unificación de NSS
  // y el principal no puede coincidir con un secundario ya registrado. La fila de la corrección se bloquea: dos PUT o un PUT y
  // un alta de secundario simultáneos se serializan.
  async guardar(usuario: UsuarioClientes, clienteId: string, correccionId: string, dto: GuardarUnificacionNssDto): Promise<UnificacionNssRespuesta> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    return this.prisma.$transaction(async (tx) => {
      await this.bloquear(tx, cliente.id, correccionId);
      const correccion = await tx.correcciones_cliente.findFirst({
        where: { id: correccionId, cliente_id: cliente.id },
        select: { tipo_correccion: { select: { nombre: true } }, unificacion_nss_detalle: { select: { id: true } } },
      });
      if (!correccion) throw new NotFoundException(CORRECCION_NO_ENCONTRADA);
      if (correccion.tipo_correccion.nombre !== TIPO_UNIFICACION_NSS) throw new BadRequestException(NO_ES_UNIFICACION);
      if (correccion.unificacion_nss_detalle) {
        const choca = await tx.unificacion_nss_secundarios.findFirst({
          where: { unificacion_id: correccion.unificacion_nss_detalle.id, nss: dto.nss_principal_elegido },
          select: { id: true },
        });
        if (choca) throw new BadRequestException(PRINCIPAL_ES_SECUNDARIO);
      }
      const datos = { nss_principal_elegido: dto.nss_principal_elegido, criterio_seleccion: dto.criterio_seleccion, etapa_institucional_actual: dto.etapa_institucional_actual };
      return tx.unificacion_nss_detalle.upsert({
        where: { correccion_id: correccionId },
        create: { correccion_id: correccionId, ...datos },
        update: datos,
        select: SELECT_DETALLE,
      });
    });
  }

  // F3: los NSS secundarios por NSS e id; lista vacía si la corrección aún no tiene detalle. 404 si no es del cliente.
  async listarSecundarios(usuario: UsuarioClientes, clienteId: string, correccionId: string): Promise<NssSecundarioRespuesta[]> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    await this.correccionDelCliente(this.prisma, cliente.id, correccionId);
    return this.prisma.unificacion_nss_secundarios.findMany({
      where: { unificacion_nss_detalle: { correccion_id: correccionId } },
      select: SELECT_SECUNDARIO,
      orderBy: [{ nss: 'asc' }, { id: 'asc' }],
    });
  }

  // F3: el secundario no puede ser el principal (400) ni repetirse (409). La tabla no tiene UNIQUE: se bloquea la corrección para
  // que dos altas simultáneas del mismo NSS no dejen duplicados.
  async agregarSecundario(usuario: UsuarioClientes, clienteId: string, correccionId: string, dto: AgregarNssSecundarioDto): Promise<NssSecundarioRespuesta> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    return this.prisma.$transaction(async (tx) => {
      await this.bloquear(tx, cliente.id, correccionId);
      await this.correccionDelCliente(tx, cliente.id, correccionId);
      const detalle = await tx.unificacion_nss_detalle.findUnique({ where: { correccion_id: correccionId }, select: { id: true, nss_principal_elegido: true } });
      if (!detalle) throw new ConflictException(PRIMERO_EL_DETALLE);
      if (dto.nss === detalle.nss_principal_elegido) throw new BadRequestException(SECUNDARIO_ES_PRINCIPAL);
      const repetido = await tx.unificacion_nss_secundarios.findFirst({ where: { unificacion_id: detalle.id, nss: dto.nss }, select: { id: true } });
      if (repetido) throw new ConflictException(SECUNDARIO_REPETIDO);
      return tx.unificacion_nss_secundarios.create({ data: { unificacion_id: detalle.id, nss: dto.nss, observaciones: dto.observaciones ?? null }, select: SELECT_SECUNDARIO });
    });
  }

  private async correccionDelCliente(db: Pick<PrismaService, 'correcciones_cliente'>, clienteId: string, correccionId: string): Promise<void> {
    const fila = await db.correcciones_cliente.findFirst({ where: { id: correccionId, cliente_id: clienteId }, select: { id: true } });
    if (!fila) throw new NotFoundException(CORRECCION_NO_ENCONTRADA);
  }

  // Bloqueo de la fila de la corrección (SQL controlado: Prisma no tiene FOR UPDATE; todo valor va como parámetro) y, con ella
  // ya bloqueada, se vuelve a comprobar que el cliente no se pausó.
  private async bloquear(tx: Prisma.TransactionClient, clienteId: string, correccionId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM correcciones_cliente WHERE id = ${correccionId}::uuid AND cliente_id = ${clienteId}::uuid FOR UPDATE`);
    const cliente = await tx.clientes.findUnique({ where: { id: clienteId }, select: { pausado: true } });
    if (!cliente) throw new NotFoundException('Cliente no encontrado.');
    exigirNoPausado(cliente);
  }
}
