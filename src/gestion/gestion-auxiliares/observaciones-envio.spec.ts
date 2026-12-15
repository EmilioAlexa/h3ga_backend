import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ParseUUIDPipe, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';
import { GestionDocumentalService } from '../gestion-documental/gestion-documental.service';
import { GestionAuxiliaresController } from './gestion-auxiliares.controller';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { GuardarObservacionesEnvioDto } from './dto/guardar-observaciones-envio.dto';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };
const version = { id: 'v2', resultado: null as string | null, comentario: null as string | null };

function setup(overrides: Record<string, unknown> = {}) {
  const envio = {
    id: 'e1', eliminado_en: null, cerrado_en: null, documento_cliente_id: null,
    estatus_envio_documento: { nombre: 'Pendiente', es_final: false },
    versiones_documento: [version], ...overrides,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'e1' }]),
    envios_documento: { findFirst: jest.fn().mockResolvedValue(envio), update: jest.fn() },
    versiones_documento: { update: jest.fn().mockImplementation(({ data }: { data: { comentario: string } }) => ({ id: 'v2', comentario: data.comentario })) },
    tareas_auxiliar: { update: jest.fn() },
    documentos_clientes: { update: jest.fn(), create: jest.fn() },
  };
  const prisma = { $transaction: jest.fn().mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx)) };
  return { service: new GestionAuxiliaresService(prisma as any, {} as any), prisma, tx, envio };
}

describe('observaciones de envíos', () => {
  it('guarda y actualiza solo el comentario de la última versión pendiente', async () => {
    const { service, tx } = setup();
    expect(await service.guardarObservacionesEnvio('e1', '  Falta firma  ', asesor)).toEqual({ id: 'v2', comentario: 'Falta firma' });
    expect(await service.guardarObservacionesEnvio('e1', '  Falta sello  ', asesor)).toEqual({ id: 'v2', comentario: 'Falta sello' });
    expect(tx.envios_documento.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'e1', OR: expect.arrayContaining([{ tareas_auxiliar: { asignado_por: asesor.id } }, { tarea_id: null, clientes: { asesor_id: asesor.id } }]) });
    expect(tx.versiones_documento.update).toHaveBeenLastCalledWith({ where: { id: 'v2' }, data: { comentario: 'Falta sello' }, select: { id: true, comentario: true } });
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
    expect(tx.documentos_clientes.create).not.toHaveBeenCalled();
  });

  it('no modifica versiones anteriores', async () => {
    const anterior = { id: 'v1', resultado: 'no_validado', comentario: 'Observación histórica' };
    const { service, tx } = setup({ versiones_documento: [version] });
    await service.guardarObservacionesEnvio('e1', 'Nueva observación', asesor);
    expect(tx.versiones_documento.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'v2' } }));
    expect(anterior.comentario).toBe('Observación histórica');
    expect(tx.envios_documento.findFirst.mock.calls[0][0].select.versiones_documento).toMatchObject({ orderBy: { numero_version: 'desc' }, take: 1 });
  });

  it.each(['auxiliar administrativo', 'administrador'])('deniega el rol %s', async (nombre) => {
    const { service, prisma } = setup();
    await expect(service.guardarObservacionesEnvio('e1', 'Texto', { ...asesor, roles: { nombre } })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([{ locked: [] }, { envio: null }, { eliminado_en: new Date() }])('oculta envíos inexistentes, ajenos o eliminados: %j', async (caso) => {
    const { service, tx } = setup(caso.eliminado_en ? { eliminado_en: caso.eliminado_en } : {});
    if (caso.locked) tx.$queryRaw.mockResolvedValue(caso.locked);
    if ('envio' in caso) tx.envios_documento.findFirst.mockResolvedValue(null);
    await expect(service.guardarObservacionesEnvio('e1', 'Texto', asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
  });

  it.each([
    { cerrado_en: new Date() }, { documento_cliente_id: 'doc1' },
    { estatus_envio_documento: { nombre: 'Cancelado', es_final: true } },
    { estatus_envio_documento: { nombre: 'Validado', es_final: true } },
  ])('deniega envíos cerrados, cancelados, validados o incorporados: %j', async (caso) => {
    const { service, tx } = setup(caso);
    await expect(service.guardarObservacionesEnvio('e1', 'Texto', asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
  });

  it('deniega un envío sin versiones', async () => {
    const { service, tx } = setup({ versiones_documento: [] });
    await expect(service.guardarObservacionesEnvio('e1', 'Texto', asesor)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
  });

  it.each(['validado', 'no_validado'])('conserva una versión ya revisada: %s', async (resultado) => {
    const { service, tx } = setup({ versiones_documento: [{ ...version, resultado }] });
    await expect(service.guardarObservacionesEnvio('e1', 'Texto', asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
  });

  it.each(['', '  ', 'x'.repeat(4001)])('rechaza comentarios vacíos o largos', async (comentario) => {
    const { service, prisma } = setup();
    await expect(service.guardarObservacionesEnvio('e1', comentario, asesor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('DTO de observaciones', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  it('acepta el comentario recortado y el límite de 4000 caracteres', async () => {
    const dto = await pipe.transform({ comentario: ` ${'x'.repeat(4000)} ` }, { type: 'body', metatype: GuardarObservacionesEnvioDto });
    expect(dto).toEqual({ comentario: 'x'.repeat(4000) });
  });
  it.each([{}, { comentario: '' }, { comentario: '   ' }, { comentario: 5 }, { comentario: null }, { comentario: 'x'.repeat(4001) }, { comentario: 'válido', resultado: 'validado' }])('rechaza cuerpos inválidos y campos adicionales: %j', async (body) => {
    await expect(pipe.transform(body, { type: 'body', metatype: GuardarObservacionesEnvioDto })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('mantiene las reglas de class-validator en el DTO', async () => {
    expect(await validate(plainToInstance(GuardarObservacionesEnvioDto, { comentario: '  ' }))).not.toHaveLength(0);
  });
});

describe('contrato del controlador de observaciones', () => {
  it('autoriza únicamente al asesor y rechaza un UUID inválido', async () => {
    expect(Reflect.getMetadata(ROLES_KEY, GestionAuxiliaresController.prototype.guardarObservaciones)).toEqual(['asesor']);
    await expect(new ParseUUIDPipe().transform('no-es-uuid', { type: 'param', data: 'id' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('lectura documental de observaciones', () => {
  const auxiliar = { id: '22222222-2222-4222-8222-222222222222', roles: { nombre: 'auxiliar administrativo' } };
  it.each([asesor, auxiliar])('devuelve el comentario de la última versión al usuario autorizado: %s', async (user) => {
    const fila = { id: 'e1', versiones_documento: [{ id: 'v2', comentario: 'Falta firma', resultado: null }] };
    const prisma = {
      clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a1' }) },
      envios_documento: { findMany: jest.fn().mockResolvedValue([fila]), findFirst: jest.fn().mockResolvedValue({ id: 'e1' }) },
      versiones_documento: { findMany: jest.fn().mockResolvedValue([{ id: 'v2', comentario: 'Falta firma' }, { id: 'v1', comentario: 'Histórica' }]) },
    };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    expect(await service.findEnvios('c1', user)).toEqual([fila]);
    expect(prisma.envios_documento.findMany.mock.calls[0][0].select.versiones_documento.select.comentario).toBe(true);
    expect(await service.findVersiones('e1', user)).toEqual([{ id: 'v2', comentario: 'Falta firma' }, { id: 'v1', comentario: 'Histórica' }]);
    expect(prisma.versiones_documento.findMany.mock.calls[0][0].select.comentario).toBe(true);
  });
});
