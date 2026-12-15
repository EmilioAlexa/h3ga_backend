import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { DocumentosRecibidoController } from './documentos-recibido.controller';
import { DocumentosRecibidoService, SOLO_ASESOR_Y_AUXILIAR_RECIBIDO } from './documentos-recibido.service';
import { CLIENTE_PAUSADO } from '../clientes/acceso-cliente';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DOC = '55555555-5555-4555-8555-555555555555';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function montar(o: { acceso?: { id: string; pausado: boolean } | null; actualizados?: number; estatusFinal?: 'si' | null } = {}) {
  const fila = { id: DOC, cliente_id: CLIENTE, tipo_documento_id: 1, nombre_archivo_original: 'a.pdf', mime_type: 'application/pdf', estatus: o.estatusFinal === undefined ? 'si' : o.estatusFinal, numero_referencia: null, fecha_carga: new Date(), subido_por: null, observaciones: null, etapa_tramite_id: null };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso) },
    documentos_clientes: {
      updateMany: jest.fn().mockResolvedValue({ count: o.actualizados ?? 1 }),
      findFirst: jest.fn().mockResolvedValue(fila),
    },
  };
  return { prisma, service: new DocumentosRecibidoService(prisma as never) };
}

describe('DocumentosRecibidoService', () => {
  it.each(['asesor', 'auxiliar administrativo'])('%s marca el documento como si, acotado al cliente', async (rol) => {
    const { service, prisma } = montar();
    const r = await service.marcarRecibido(usuario(rol), CLIENTE, DOC);
    expect(prisma.documentos_clientes.updateMany).toHaveBeenCalledWith({ where: { id: DOC, cliente_id: CLIENTE, eliminado_en: null }, data: { estatus: 'si' } });
    expect(r.estatus).toBe('si');
    expect(r).not.toHaveProperty('archivo_path');
  });
  it.each(['administrador', 'administrador financiero', 'otro'])('%s recibe 403 sin tocar la base', async (rol) => {
    const { service, prisma } = montar();
    await expect(service.marcarRecibido(usuario(rol), CLIENTE, DOC)).rejects.toEqual(new ForbiddenException(SOLO_ASESOR_Y_AUXILIAR_RECIBIDO));
    await expect(service.marcarRecibido(usuario(), CLIENTE, DOC)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(prisma.documentos_clientes.updateMany).not.toHaveBeenCalled();
  });
  it('cliente fuera de alcance: 404 sin actualizar nada', async () => {
    const { service, prisma } = montar({ acceso: null });
    await expect(service.marcarRecibido(usuario('asesor'), CLIENTE, DOC)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.documentos_clientes.updateMany).not.toHaveBeenCalled();
  });
  it('cliente pausado: 409 sin actualizar nada', async () => {
    const { service, prisma } = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(service.marcarRecibido(usuario('asesor'), CLIENTE, DOC)).rejects.toEqual(new ConflictException(CLIENTE_PAUSADO));
    expect(prisma.documentos_clientes.updateMany).not.toHaveBeenCalled();
  });
  it('documento inexistente o de otro cliente (0 filas): 404', async () => {
    const { service } = montar({ actualizados: 0 });
    await expect(service.marcarRecibido(usuario('asesor'), CLIENTE, DOC)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('si el documento desaparece entre la actualización y la lectura: 404', async () => {
    const { service, prisma } = montar();
    prisma.documentos_clientes.findFirst.mockResolvedValue(null);
    await expect(service.marcarRecibido(usuario('asesor'), CLIENTE, DOC)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DocumentosRecibidoController', () => {
  it('ruta PATCH :documentoId/recibido restringida a asesor y auxiliar administrativo', () => {
    const reflector = new Reflector();
    expect(reflector.get(ROLES_KEY, DocumentosRecibidoController)).toEqual(['asesor', 'auxiliar administrativo']);
    expect(Reflect.getMetadata(PATH_METADATA, DocumentosRecibidoController.prototype.marcarRecibido)).toBe(':documentoId/recibido');
    expect(Reflect.getMetadata(PATH_METADATA, DocumentosRecibidoController)).toBe('clientes/:clienteId/documentos');
  });
});
