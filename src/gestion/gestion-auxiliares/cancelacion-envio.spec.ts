import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { GestionAuxiliaresController } from './gestion-auxiliares.controller';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';
import { RevisarEnvioDto } from './dto/revisar-envio.dto';
import { GestionDocumentalService } from '../gestion-documental/gestion-documental.service';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };

function fixture(overrides: Record<string, unknown> = {}) {
  const envio = {
    id: 'e1', cliente_id: 'c1', tarea_id: 't1', eliminado_en: null, cerrado_en: null,
    documento_cliente_id: null, estatus_envio_documento: { nombre: 'Pendiente', es_final: false },
    versiones_documento: [{ id: 'v1', resultado: null, comentario: 'Conservar' }],
    documentos_clientes: null, ...overrides,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'e1' }]),
    envios_documento: { findFirst: jest.fn().mockResolvedValue(envio), update: jest.fn().mockResolvedValue({ id: 'e1' }), findMany: jest.fn(), findUnique: jest.fn() },
    versiones_documento: { update: jest.fn() },
    tareas_auxiliar: { update: jest.fn(), findUnique: jest.fn() },
    documentos_clientes: { create: jest.fn(), update: jest.fn() },
  };
  const prisma = {
    envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1' }) },
    estatus_envio_documento: { findUnique: jest.fn().mockResolvedValue({ id: 4 }) },
    $transaction: jest.fn().mockImplementation((cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  return { service: new GestionAuxiliaresService(prisma as any, {} as any), prisma, tx };
}

describe('cancelación mediante revisión', () => {
  it.each([null, 't1'])('cancela un envío abierto con tarea_id=%s sin tocar versión ni tarea', async (tarea_id) => {
    const { service, prisma, tx } = fixture({ tarea_id });
    const result = await service.revisarEnvio('e1', 'cancelado', undefined, asesor);
    expect(result).toEqual({ id: 'e1', estatus: 'Cancelado', cerrado_en: expect.any(Date) });
    expect(prisma.estatus_envio_documento.findUnique).toHaveBeenCalledWith({ where: { nombre: 'Cancelado' } });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.envios_documento.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { estatus_id: 4, actualizado_en: expect.any(Date), cerrado_en: expect.any(Date) } });
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
    expect(tx.documentos_clientes.create).not.toHaveBeenCalled();
  });

  it('permite cancelar un envío abierto no validado y conserva sus observaciones', async () => {
    const { service, tx } = fixture({ estatus_envio_documento: { nombre: 'No validado', es_final: false }, versiones_documento: [{ id: 'v1', resultado: 'no_validado', comentario: 'Falta firma' }] });
    await service.revisarEnvio('e1', 'cancelado', undefined, asesor);
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
    expect(tx.envios_documento.update).toHaveBeenCalledTimes(1);
  });

  it.each([null, 'Observaciones del asesor'])('cancela un pendiente con comentario previo %s sin modificarlo', async (comentario) => {
    const version = { id: 'v1', numero_version: 1, resultado: null, comentario, archivo_path: 'v1.pdf' };
    const { service, tx } = fixture({ versiones_documento: [version] });
    await service.revisarEnvio('e1', 'cancelado', undefined, asesor);
    expect(version).toEqual({ id: 'v1', numero_version: 1, resultado: null, comentario, archivo_path: 'v1.pdf' });
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
  });

  it('reproduce observaciones, corrección con nueva versión y cancelación sin perder el historial', async () => {
    const anterior = { id: 'v1', numero_version: 1, resultado: null, comentario: null as string | null, archivo_path: 'original.pdf' };
    const { service, tx } = fixture({ versiones_documento: [anterior] });
    tx.versiones_documento.update.mockImplementation(async ({ data }: { data: { comentario: string } }) => {
      anterior.comentario = data.comentario;
      return { id: anterior.id, comentario: anterior.comentario };
    });
    await service.guardarObservacionesEnvio('e1', 'Falta firma', asesor);
    const corregida = { id: 'v2', numero_version: 2, resultado: null, comentario: null, archivo_path: 'corregida.pdf' };
    tx.envios_documento.findFirst.mockResolvedValueOnce({
      id: 'e1', cliente_id: 'c1', tarea_id: 't1', eliminado_en: null, cerrado_en: null,
      documento_cliente_id: null, estatus_envio_documento: { nombre: 'Pendiente', es_final: false },
      versiones_documento: [corregida], documentos_clientes: null,
    });
    await service.revisarEnvio('e1', 'cancelado', undefined, asesor);
    expect(anterior).toEqual({ id: 'v1', numero_version: 1, resultado: null, comentario: 'Falta firma', archivo_path: 'original.pdf' });
    expect(corregida).toEqual({ id: 'v2', numero_version: 2, resultado: null, comentario: null, archivo_path: 'corregida.pdf' });
    expect(tx.versiones_documento.update).toHaveBeenCalledTimes(1);
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
    expect(tx.envios_documento.update).toHaveBeenCalledTimes(1);
  });

  it('ignora el comentario recibido directamente en el servicio al cancelar', async () => {
    const { service, tx } = fixture();
    await expect(service.revisarEnvio('e1', 'cancelado', 'No debe guardarse', asesor)).resolves.toMatchObject({ estatus: 'Cancelado' });
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
  });

  it.each([
    { estatus_envio_documento: { nombre: 'Cancelado', es_final: true } },
    { estatus_envio_documento: { nombre: 'Validado', es_final: true } },
    { documento_cliente_id: 'doc1' }, { cerrado_en: new Date() },
  ])('rechaza cancelar un envío final, cerrado o incorporado: %j', async (overrides) => {
    const { service, tx } = fixture(overrides);
    await expect(service.revisarEnvio('e1', 'cancelado', undefined, asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
  });

  it('rechaza un envío eliminado lógicamente', async () => {
    const { service, tx } = fixture({ eliminado_en: new Date() });
    await expect(service.revisarEnvio('e1', 'cancelado', undefined, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
  });

  it.each(['validado', 'no_validado'] as const)('impide %s después de cancelar', async (resultado) => {
    const { service, tx } = fixture({ estatus_envio_documento: { nombre: 'Cancelado', es_final: true } });
    await expect(service.revisarEnvio('e1', resultado, resultado === 'no_validado' ? 'Falta firma' : undefined, asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
  });

  it('oculta el envío a un asesor ajeno y deniega los otros roles', async () => {
    const { service, prisma } = fixture();
    prisma.envios_documento.findFirst.mockResolvedValue(null);
    await expect(service.revisarEnvio('e1', 'cancelado', undefined, asesor)).rejects.toBeInstanceOf(NotFoundException);
    for (const nombre of ['auxiliar administrativo', 'administrador']) {
      await expect(service.revisarEnvio('e1', 'cancelado', undefined, { ...asesor, roles: { nombre } })).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('requiere el catálogo Cancelado', async () => {
    const { service, prisma } = fixture();
    prisma.estatus_envio_documento.findUnique.mockResolvedValue(null);
    await expect(service.revisarEnvio('e1', 'cancelado', undefined, asesor)).rejects.toMatchObject({ status: 503 });
  });

  it('excluye cancelados y eliminados del cálculo, y exige al menos un activo validado', async () => {
    const { service, prisma, tx } = fixture();
    prisma.estatus_envio_documento.findUnique.mockResolvedValue({ id: 3 });
    const documental = { incorporarVersionAprobada: jest.fn().mockResolvedValue({ documento: { id: 'doc1' }, archivosReemplazados: [] }) };
    const sujeto = new GestionAuxiliaresService(prisma as any, documental as any);
    tx.envios_documento.findMany.mockResolvedValue([
      { eliminado_en: null, estatus_envio_documento: { nombre: 'Cancelado' }, versiones_documento: [{ resultado: null }] },
      { eliminado_en: new Date(), estatus_envio_documento: { nombre: 'Pendiente' }, versiones_documento: [{ resultado: null }] },
      { eliminado_en: null, estatus_envio_documento: { nombre: 'Validado' }, versiones_documento: [{ resultado: 'validado' }] },
    ]);
    await sujeto.revisarEnvio('e1', 'validado', undefined, asesor);
    expect(tx.tareas_auxiliar.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estatus: 'validada' }) }));
    tx.tareas_auxiliar.update.mockClear();
    tx.envios_documento.findMany.mockResolvedValue([{ eliminado_en: null, estatus_envio_documento: { nombre: 'Cancelado' }, versiones_documento: [{ resultado: null }] }]);
    await sujeto.revisarEnvio('e1', 'validado', undefined, asesor);
    expect(tx.tareas_auxiliar.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estatus: 'en_revision' }) }));
    expect(service).toBeDefined();
  });
});

describe('contrato cancelado', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  it.each(['validado', 'no_validado', 'cancelado'])('admite resultado %s', async (resultado) => {
    await expect(pipe.transform(resultado === 'no_validado' ? { resultado, comentario: 'Corregir' } : { resultado }, { type: 'body', metatype: RevisarEnvioDto })).resolves.toMatchObject({ resultado });
  });
  it.each([{ resultado: 'otro' }, { resultado: 'cancelado', extra: true }])('rechaza resultado o propiedad inválida: %j', async (body) => {
    await expect(pipe.transform(body, { type: 'body', metatype: RevisarEnvioDto })).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([
    {}, { comentario: 'texto' }, { observacion: 'texto' },
    { comentario: '', observacion: '' }, { comentario: null, observacion: null },
    { comentario: 'texto', observacion: 'otra observación' },
    { comentario: 123, observacion: { texto: 'ignorar' } },
  ])('ignora comentario y observacion durante la cancelación: %j', async (extra) => {
    const service = { revisarEnvio: jest.fn() };
    const controller = new GestionAuxiliaresController(service as any);
    const dto = await pipe.transform({ resultado: 'cancelado', ...extra }, { type: 'body', metatype: RevisarEnvioDto });
    controller.revisar('e1', dto as RevisarEnvioDto, asesor);
    expect(service.revisarEnvio).toHaveBeenCalledWith('e1', 'cancelado', undefined, asesor);
  });
});

describe('historial de envíos cancelados', () => {
  const auxiliar = { id: '22222222-2222-4222-8222-222222222222', roles: { nombre: 'auxiliar administrativo' } };
  it('conserva el estado Cancelado, versiones y descarga para el auxiliar autorizado', async () => {
    const envio = { id: 'e1', estatus_envio_documento: { nombre: 'Cancelado', es_final: true }, versiones_documento: [{ id: 'v1', comentario: 'Conservar' }] };
    const storage = { get: jest.fn().mockResolvedValue({ stream: 'archivo' }) };
    const prisma = {
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a1' }) },
      envios_documento: { findMany: jest.fn().mockResolvedValue([envio]), findFirst: jest.fn().mockResolvedValue({ id: 'e1' }) },
      versiones_documento: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', comentario: 'Conservar' }]), findUnique: jest.fn().mockResolvedValue({ id: 'v1', envio_id: 'e1', archivo_path: 'clave.pdf', nombre_archivo_original: 'archivo.pdf', mime_type: 'application/pdf' }) },
    };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    expect(await service.findEnvios('c1', auxiliar)).toEqual([envio]);
    expect(prisma.envios_documento.findMany.mock.calls[0][0].select.estatus_envio_documento).toBeDefined();
    expect(await service.findVersiones('e1', auxiliar)).toEqual([{ id: 'v1', comentario: 'Conservar' }]);
    expect((await service.downloadVersion('v1', auxiliar)).filename).toBe('archivo.pdf');
    expect(storage.get).toHaveBeenCalledWith('clave.pdf');
  });
});
