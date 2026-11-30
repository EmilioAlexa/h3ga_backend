import { ForbiddenException } from '@nestjs/common';
import { alcanceClientes, CLIENTE_NO_PAUSADO } from './alcance-clientes';

const ID = '11111111-1111-4111-8111-111111111111';
const con = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

describe('alcanceClientes', () => {
  it('asesor: solo sus clientes, con el id como parámetro', () => {
    const sql = alcanceClientes(con('asesor'));
    expect(sql.sql).toContain('c.asesor_id = ?::uuid');
    expect(sql.values).toEqual([ID]);
  });

  it('auxiliar administrativo: solo clientes con autorización activa en cliente_auxiliares', () => {
    const sql = alcanceClientes(con('auxiliar administrativo'));
    expect(sql.sql).toContain('cliente_auxiliares');
    expect(sql.sql).toContain('ca_alcance.cliente_id = c.id');
    expect(sql.sql).toContain('ca_alcance.auxiliar_id = ?::uuid');
    expect(sql.sql).toContain('ca_alcance.activo = true');
    expect(sql.values).toEqual([ID]);
  });

  it('administrador: todos los clientes, sin parámetros', () => {
    const sql = alcanceClientes(con('administrador'));
    expect(sql.sql).toBe('TRUE');
    expect(sql.values).toEqual([]);
  });

  it.each(['administrador financiero', 'supervisor', 'auxiliar', 'ASESOR', ''])(
    'el rol "%s" lanza ForbiddenException',
    (rol) => {
      expect(() => alcanceClientes(con(rol))).toThrow(ForbiddenException);
    },
  );

  it('un usuario sin rol lanza ForbiddenException', () => {
    expect(() => alcanceClientes(con())).toThrow(ForbiddenException);
    expect(() => alcanceClientes({ id: ID })).toThrow(ForbiddenException);
  });

  it('un id con intento de inyección viaja como parámetro, no en el texto SQL', () => {
    const sql = alcanceClientes({ id: "x'; DROP TABLE clientes;--", roles: { nombre: 'asesor' } });
    expect(sql.sql).not.toContain('DROP');
    expect(sql.values).toEqual(["x'; DROP TABLE clientes;--"]);
  });

  it('los clientes pausados se excluyen con NOT c.pausado', () => {
    expect(CLIENTE_NO_PAUSADO.sql).toBe('NOT c.pausado');
  });
});
