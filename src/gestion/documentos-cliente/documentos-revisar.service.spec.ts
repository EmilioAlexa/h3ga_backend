import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { CLIENTE_PAUSADO } from '../clientes/acceso-cliente';
import { DocumentosRevisarController } from './documentos-revisar.controller';
import {
  DOCUMENTO_CONFIRMADO_REVISION,
  DocumentosRevisarService,
  OBSERVACION_REQUERIDA_REVISION,
  SIN_CAMBIOS_REVISION,
  SOLO_ASESOR_Y_AUXILIAR_REVISION,
} from './documentos-revisar.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DOC = '55555555-5555-4555-8555-555555555555';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

interface Opciones {
  acceso?: { id: string; pausado: boolean } | null;
  bloqueadas?: number;
  estatusActual?: 'si' | 'no' | 'por_confirmar' | null;
  observacionesActual?: string | null;
  envios?: number;
  servicios?: number;
  desaparece?: boolean;
}

function montar(o: Opciones = {}) {
  const actual = {
    estatus: o.estatusActual ?? null,
    observaciones: o.observacionesActual ?? null,
    _count: { envios_documento: o.envios ?? 0, serviciosComplementariosDocumentos: o.servicios ?? 0 },
  };
  const fila = {
    id: DOC,
    cliente_id: CLIENTE,
    tipo_documento_id: 1,
    nombre_archivo_original: 'acta.pdf',
    mime_type: 'application/pdf',
    estatus: 'si' as const,
    numero_referencia: 'REF-1',
    fecha_carga: new Date('2026-01-01T00:00:00Z'),
    subido_por: null,
    observaciones: null,
    etapa_tramite_id: null,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue(o.bloqueadas === 0 ? [] : [{ id: DOC }]),
    documentos_clientes: {
      findUnique: jest.fn().mockResolvedValue(o.desaparece ? null : actual),
      update: jest.fn().mockResolvedValue(fila),
    },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso) },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  return { prisma, tx, service: new DocumentosRevisarService(prisma as never) };
}

describe('DocumentosRevisarService', () => {
  it.each(['asesor', 'auxiliar administrativo'])('%s cambia el estatus y guarda la observación de una corrección', async (rol) => {
    const { service, tx } = montar();
    const r = await service.revisar(usuario(rol), CLIENTE, DOC, { estatus: 'no', observaciones: '  Falta la firma  ' });
    expect(tx.documentos_clientes.update).toHaveBeenCalledWith({ where: { id: DOC }, data: { estatus: 'no', observaciones: 'Falta la firma' }, select: expect.any(Object) });
    expect(r).toMatchObject({ id: DOC, estatus: 'si', general: true });
    expect(r).not.toHaveProperty('archivo_path');
  });

  it.each(['administrador', 'administrador financiero', 'otro'])('%s recibe 403 sin consultar la base', async (rol) => {
    const { service, prisma } = montar();
    await expect(service.revisar(usuario(rol), CLIENTE, DOC, { estatus: 'si' })).rejects.toEqual(new ForbiddenException(SOLO_ASESOR_Y_AUXILIAR_REVISION));
    await expect(service.revisar(usuario(), CLIENTE, DOC, { estatus: 'si' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
  });

  it('rechaza una revisión sin campos', async () => {
    const { service, tx } = montar();
    await expect(service.revisar(usuario('asesor'), CLIENTE, DOC, {})).rejects.toEqual(new BadRequestException(SIN_CAMBIOS_REVISION));
    expect(tx.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('exige observación efectiva cuando el estatus es no', async () => {
    const { service, tx } = montar();
    await expect(service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'no' })).rejects.toEqual(new BadRequestException(OBSERVACION_REQUERIDA_REVISION));
    await expect(service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'no', observaciones: '   ' })).rejects.toEqual(new BadRequestException(OBSERVACION_REQUERIDA_REVISION));
    expect(tx.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('acepta el estatus no si ya había una observación guardada', async () => {
    const { service, tx } = montar({ observacionesActual: 'Falta el sello' });
    await service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'no' });
    expect(tx.documentos_clientes.update).toHaveBeenCalledWith({ where: { id: DOC }, data: { estatus: 'no' }, select: expect.any(Object) });
  });

  it('no degrada un documento aprobado ni uno referenciado', async () => {
    for (const opciones of [{ estatusActual: 'si' as const }, { envios: 1 }, { servicios: 1 }]) {
      const { service, tx } = montar(opciones);
      await expect(service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'por_confirmar' })).rejects.toEqual(new ConflictException(DOCUMENTO_CONFIRMADO_REVISION));
      expect(tx.documentos_clientes.update).not.toHaveBeenCalled();
    }
  });

  it('permite mantener el estatus si aunque el documento esté confirmado', async () => {
    const { service, tx } = montar({ estatusActual: 'si' });
    await service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'si', observaciones: 'Verificado' });
    expect(tx.documentos_clientes.update).toHaveBeenCalledWith({ where: { id: DOC }, data: { estatus: 'si', observaciones: 'Verificado' }, select: expect.any(Object) });
  });

  it('el folio es inmutable: numero_referencia se acepta pero nunca se escribe, ni solo ni junto a otros campos', async () => {
    const { service, tx } = montar();
    await service.revisar(usuario('asesor'), CLIENTE, DOC, { numero_referencia: '  REF-9  ' });
    expect(tx.documentos_clientes.update).toHaveBeenCalledWith({ where: { id: DOC }, data: {}, select: expect.any(Object) });
    await service.revisar(usuario('asesor'), CLIENTE, DOC, { numero_referencia: null });
    expect(tx.documentos_clientes.update).toHaveBeenLastCalledWith({ where: { id: DOC }, data: {}, select: expect.any(Object) });
    await service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'no', observaciones: 'Falta', numero_referencia: 'OTRO' });
    expect(tx.documentos_clientes.update).toHaveBeenLastCalledWith({ where: { id: DOC }, data: { estatus: 'no', observaciones: 'Falta' }, select: expect.any(Object) });
    for (const [datos] of tx.documentos_clientes.update.mock.calls.map((c: any[]) => [c[0].data])) expect(datos).not.toHaveProperty('numero_referencia');
  });

  it('cliente fuera de alcance o pausado no se modifica', async () => {
    const fuera = montar({ acceso: null });
    await expect(fuera.service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'si' })).rejects.toBeInstanceOf(NotFoundException);
    expect(fuera.tx.documentos_clientes.update).not.toHaveBeenCalled();
    const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(pausado.service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'si' })).rejects.toEqual(new ConflictException(CLIENTE_PAUSADO));
    expect(pausado.tx.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('documento de otro cliente o inexistente responde 404', async () => {
    const otro = montar({ bloqueadas: 0 });
    await expect(otro.service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'si' })).rejects.toBeInstanceOf(NotFoundException);
    expect(otro.tx.documentos_clientes.update).not.toHaveBeenCalled();
    const borrado = montar({ desaparece: true });
    await expect(borrado.service.revisar(usuario('asesor'), CLIENTE, DOC, { estatus: 'si' })).rejects.toBeInstanceOf(NotFoundException);
    expect(borrado.tx.documentos_clientes.update).not.toHaveBeenCalled();
  });
});

describe('DocumentosRevisarController', () => {
  it('ruta PATCH :documentoId restringida a asesor y auxiliar administrativo', () => {
    const reflector = new Reflector();
    expect(reflector.get(ROLES_KEY, DocumentosRevisarController)).toEqual(['asesor', 'auxiliar administrativo']);
    expect(Reflect.getMetadata(PATH_METADATA, DocumentosRevisarController.prototype.revisar)).toBe(':documentoId');
    expect(Reflect.getMetadata(PATH_METADATA, DocumentosRevisarController)).toBe('clientes/:clienteId/documentos');
  });
});
