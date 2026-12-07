import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { ClientesAuxiliaresService } from './clientes-auxiliares.service';

const ASESOR = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };
const ADMIN = { id: '33333333-3333-4333-8333-333333333333', roles: { nombre: 'administrador' } };
const AUX = { id: '22222222-2222-4222-8222-222222222222', roles: { nombre: 'auxiliar administrativo' } };
const FIN = { id: '44444444-4444-4444-8444-444444444444', roles: { nombre: 'administrador financiero' } };
const CLIENTE = '55555555-5555-4555-8555-555555555555';
const FILA = '66666666-6666-4666-8666-666666666666';

function montar(opciones: { pausado?: boolean; cliente?: boolean; fila?: boolean } = {}) {
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(opciones.cliente === false ? null : { id: CLIENTE, pausado: opciones.pausado ?? false }) },
    cliente_auxiliares: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(opciones.fila === false ? null : { id: FILA }),
    },
  };
  const asignaciones = { createAsignacion: jest.fn().mockResolvedValue({ id: FILA }), updateAsignacion: jest.fn().mockResolvedValue({ id: FILA }) };
  return { prisma, asignaciones, service: new ClientesAuxiliaresService(prisma as never, asignaciones as never) };
}
const duplicado = () => new Prisma.PrismaClientKnownRequestError('duplicado', { code: 'P2002', clientVersion: 'test' });

describe('ClientesAuxiliaresService', () => {
  describe('listar', () => {
    it('trae todas las autorizaciones del cliente (sin filtrar por activo), de la más antigua a la más reciente y desempatando por id', async () => {
      const { prisma, service } = montar();
      await service.listar(ASESOR, CLIENTE);
      expect(prisma.cliente_auxiliares.findMany).toHaveBeenCalledWith({
        where: { cliente_id: CLIENTE },
        select: { id: true, cliente_id: true, auxiliar_id: true, autorizado_por: true, fecha_autorizacion: true, activo: true },
        orderBy: [{ fecha_autorizacion: 'asc' }, { id: 'asc' }],
      });
    });
    it('el asesor solo ve a sus clientes; el administrador a cualquiera', async () => {
      const a = montar();
      await a.service.listar(ASESOR, CLIENTE);
      expect(a.prisma.clientes.findFirst.mock.calls[0][0].where).toMatchObject({ id: CLIENTE, asesor_id: ASESOR.id });
      const b = montar();
      await b.service.listar(ADMIN, CLIENTE);
      expect(b.prisma.clientes.findFirst.mock.calls[0][0].where).toEqual({ id: CLIENTE });
    });
    it('un cliente pausado se puede leer', async () => {
      const { service } = montar({ pausado: true });
      await expect(service.listar(ASESOR, CLIENTE)).resolves.toEqual([]);
    });
    it('cliente fuera del alcance o id que no es UUID: 404 sin consultar autorizaciones', async () => {
      const a = montar({ cliente: false });
      await expect(a.service.listar(ASESOR, CLIENTE)).rejects.toBeInstanceOf(NotFoundException);
      expect(a.prisma.cliente_auxiliares.findMany).not.toHaveBeenCalled();
      const b = montar();
      await expect(b.service.listar(ASESOR, 'no-uuid')).rejects.toBeInstanceOf(NotFoundException);
      expect(b.prisma.clientes.findFirst).not.toHaveBeenCalled();
    });
    it('el rol sin acceso a clientes (financiero) recibe 403', async () => {
      const { service, prisma } = montar();
      await expect(service.listar(FIN, CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('autorizar', () => {
    it('delega en createAsignacion con el cliente de la ruta, el auxiliar pedido y el usuario del token', async () => {
      const { service, asignaciones } = montar();
      await expect(service.autorizar(ASESOR, CLIENTE, AUX.id)).resolves.toEqual({ id: FILA });
      expect(asignaciones.createAsignacion).toHaveBeenCalledTimes(1);
      expect(asignaciones.createAsignacion).toHaveBeenCalledWith({ cliente_id: CLIENTE, auxiliar_id: AUX.id }, ASESOR);
    });
    it.each([ADMIN, AUX, FIN])('solo el asesor escribe: %p recibe 403 sin tocar nada', async (usuario) => {
      const { service, asignaciones, prisma } = montar();
      await expect(service.autorizar(usuario, CLIENTE, AUX.id)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
      expect(asignaciones.createAsignacion).not.toHaveBeenCalled();
    });
    it('cliente ajeno: 404; cliente pausado: 409; en ambos no se escribe', async () => {
      const a = montar({ cliente: false });
      await expect(a.service.autorizar(ASESOR, CLIENTE, AUX.id)).rejects.toBeInstanceOf(NotFoundException);
      const b = montar({ pausado: true });
      await expect(b.service.autorizar(ASESOR, CLIENTE, AUX.id)).rejects.toBeInstanceOf(ConflictException);
      expect(a.asignaciones.createAsignacion).not.toHaveBeenCalled();
      expect(b.asignaciones.createAsignacion).not.toHaveBeenCalled();
    });
    it('el rechazo del servicio (destino que no es auxiliar) se propaga tal cual', async () => {
      const { service, asignaciones } = montar();
      asignaciones.createAsignacion.mockRejectedValue(new BadRequestException('no auxiliar'));
      await expect(service.autorizar(ASESOR, CLIENTE, AUX.id)).rejects.toBeInstanceOf(BadRequestException);
      expect(asignaciones.createAsignacion).toHaveBeenCalledTimes(1);
    });
    it('un duplicado (alta simultánea del mismo par) se reintenta una vez y actualiza la fila ganadora', async () => {
      const { service, asignaciones } = montar();
      asignaciones.createAsignacion.mockRejectedValueOnce(duplicado());
      await expect(service.autorizar(ASESOR, CLIENTE, AUX.id)).resolves.toEqual({ id: FILA });
      expect(asignaciones.createAsignacion).toHaveBeenCalledTimes(2);
    });
    it('si el reintento también falla, el error sale (no hay bucle)', async () => {
      const { service, asignaciones } = montar();
      asignaciones.createAsignacion.mockRejectedValue(duplicado());
      await expect(service.autorizar(ASESOR, CLIENTE, AUX.id)).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect(asignaciones.createAsignacion).toHaveBeenCalledTimes(2);
    });
    it('otro error de Prisma no se reintenta', async () => {
      const { service, asignaciones } = montar();
      asignaciones.createAsignacion.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('otro', { code: 'P2003', clientVersion: 'test' }));
      await expect(service.autorizar(ASESOR, CLIENTE, AUX.id)).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect(asignaciones.createAsignacion).toHaveBeenCalledTimes(1);
    });
  });

  describe('cambiar', () => {
    it('comprueba que la autorización sea del cliente y delega en updateAsignacion', async () => {
      const { service, asignaciones, prisma } = montar();
      await expect(service.cambiar(ASESOR, CLIENTE, FILA, false)).resolves.toEqual({ id: FILA });
      expect(prisma.cliente_auxiliares.findFirst).toHaveBeenCalledWith({ where: { id: FILA, cliente_id: CLIENTE }, select: { id: true } });
      expect(asignaciones.updateAsignacion).toHaveBeenCalledWith(FILA, false, ASESOR);
    });
    it('conserva el valor de activo (true y false)', async () => {
      const { service, asignaciones } = montar();
      await service.cambiar(ASESOR, CLIENTE, FILA, true);
      expect(asignaciones.updateAsignacion).toHaveBeenLastCalledWith(FILA, true, ASESOR);
    });
    it('autorización de otro cliente: 404 sin actualizar', async () => {
      const { service, asignaciones } = montar({ fila: false });
      await expect(service.cambiar(ASESOR, CLIENTE, FILA, false)).rejects.toThrow('Autorización no encontrada.');
      expect(asignaciones.updateAsignacion).not.toHaveBeenCalled();
    });
    it.each([ADMIN, AUX, FIN])('solo el asesor escribe: %p recibe 403', async (usuario) => {
      const { service, asignaciones } = montar();
      await expect(service.cambiar(usuario, CLIENTE, FILA, false)).rejects.toBeInstanceOf(ForbiddenException);
      expect(asignaciones.updateAsignacion).not.toHaveBeenCalled();
    });
    it('cliente ajeno 404 y cliente pausado 409, sin actualizar', async () => {
      const a = montar({ cliente: false });
      await expect(a.service.cambiar(ASESOR, CLIENTE, FILA, false)).rejects.toBeInstanceOf(NotFoundException);
      const b = montar({ pausado: true });
      await expect(b.service.cambiar(ASESOR, CLIENTE, FILA, false)).rejects.toBeInstanceOf(ConflictException);
      expect(a.asignaciones.updateAsignacion).not.toHaveBeenCalled();
      expect(b.asignaciones.updateAsignacion).not.toHaveBeenCalled();
    });
  });
});
