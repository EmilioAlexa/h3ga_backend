import { BadRequestException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOGO_TIPOS_DOCUMENTO, ETIQUETA_GRUPO, NOMBRES_CATALOGO } from './catalogo-tipos-documento';
import { exigirTipoEnCatalogo, formatoFolio, prefijoAnio, siguienteFolio, TIPO_FUERA_DE_CATALOGO } from './folio-documento';

describe('formato del folio AA-MM-NNN (hora local de negocio, Cancún UTC-5)', () => {
  it('año y mes de 2 dígitos y consecutivo de al menos 3 dígitos', () => {
    const ahora = new Date('2026-03-05T18:00:00Z');
    expect(formatoFolio(ahora, 1)).toBe('26-03-001');
    expect(formatoFolio(ahora, 42)).toBe('26-03-042');
    expect(formatoFolio(ahora, 999)).toBe('26-03-999');
  });
  it('pasa de 999 sin truncar', () => {
    const ahora = new Date('2026-03-05T18:00:00Z');
    expect(formatoFolio(ahora, 1000)).toBe('26-03-1000');
    expect(formatoFolio(ahora, 12345)).toBe('26-03-12345');
  });
  it('usa la fecha local, no la UTC: 31 de diciembre 23:30 en Cancún ya es 1 de enero en UTC', () => {
    const ahora = new Date('2027-01-01T04:30:00Z');
    expect(prefijoAnio(ahora)).toBe('26');
    expect(formatoFolio(ahora, 7)).toBe('26-12-007');
  });
  it('el 1 de enero local cambia el año', () => {
    const ahora = new Date('2027-01-01T05:00:00Z');
    expect(prefijoAnio(ahora)).toBe('27');
    expect(formatoFolio(ahora, 1)).toBe('27-01-001');
  });
});

describe('siguienteFolio', () => {
  const montar = (maximo: unknown) => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), $queryRaw: jest.fn().mockResolvedValue([{ maximo }]) };
    return tx as never;
  };
  const ahora = new Date('2026-06-10T18:00:00Z');

  it('sin folios del año empieza en 001', async () => {
    expect(await siguienteFolio(montar(null), ahora)).toBe('26-06-001');
  });
  it('suma uno al mayor consecutivo del año (viene como bigint)', async () => {
    expect(await siguienteFolio(montar(BigInt(41)), ahora)).toBe('26-06-042');
    expect(await siguienteFolio(montar(999), ahora)).toBe('26-06-1000');
  });
  it('toma el bloqueo advisory del año ANTES de leer el consecutivo', async () => {
    const orden: string[] = [];
    const tx = {
      $executeRaw: jest.fn().mockImplementation(async () => { orden.push('candado'); return 0; }),
      $queryRaw: jest.fn().mockImplementation(async () => { orden.push('lectura'); return [{ maximo: null }]; }),
    };
    await siguienteFolio(tx as never, ahora);
    expect(orden).toEqual(['candado', 'lectura']);
  });
});

describe('exigirTipoEnCatalogo', () => {
  it('un tipo fuera del catálogo da 400', async () => {
    const tx = { tipo_documento: { findFirst: jest.fn().mockResolvedValue(null) } };
    await expect(exigirTipoEnCatalogo(tx as never, 7)).rejects.toMatchObject({ message: TIPO_FUERA_DE_CATALOGO });
    await expect(exigirTipoEnCatalogo(tx as never, 7)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.tipo_documento.findFirst).toHaveBeenCalledWith({ where: { id: 7, nombre: { in: expect.arrayContaining(['CURP actualizada']) } }, select: { id: true, nombre: true } });
  });
  it('un tipo del catálogo se devuelve', async () => {
    const tx = { tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 2, nombre: 'CURP actualizada' }) } };
    await expect(exigirTipoEnCatalogo(tx as never, 2)).resolves.toEqual({ id: 2, nombre: 'CURP actualizada' });
  });
});

describe('catálogo de la matriz documental', () => {
  it('son 47 documentos: 26 de cliente, 12 oficiales y 9 H3GA, con ids y nombres únicos', () => {
    expect(CATALOGO_TIPOS_DOCUMENTO).toHaveLength(47);
    const por = (g: string) => CATALOGO_TIPOS_DOCUMENTO.filter((t) => t.grupo === g).length;
    expect([por('cliente'), por('oficial'), por('h3ga')]).toEqual([26, 12, 9]);
    expect(new Set(CATALOGO_TIPOS_DOCUMENTO.map((t) => t.id)).size).toBe(47);
    expect(new Set(NOMBRES_CATALOGO).size).toBe(47);
    expect(Object.keys(ETIQUETA_GRUPO)).toEqual(['cliente', 'oficial', 'h3ga']);
  });
  it('los grupos van en bloque y en orden', () => {
    const grupos = CATALOGO_TIPOS_DOCUMENTO.map((t) => t.grupo).filter((g, i, a) => i === 0 || g !== a[i - 1]);
    expect(grupos).toEqual(['cliente', 'oficial', 'h3ga']);
  });
  it('los nombres van tal cual el Excel: sin prefijo " - ", sin espacios dobles ni en los extremos', () => {
    for (const nombre of NOMBRES_CATALOGO) {
      expect(nombre).toBe(nombre.trim());
      expect(nombre).not.toMatch(/^- |\s{2}/);
    }
  });
  it('la migración renombra los equivalentes y agrega los demás con los mismos ids y nombres del catálogo', () => {
    const sql = readFileSync(join(__dirname, '../../../prisma/migrations/20261214120000_catalogo_tipos_documento_matriz/migration.sql'), 'utf8');
    const renombres = [...sql.matchAll(/UPDATE "tipo_documento" SET "nombre" = '((?:[^']|'')+)' WHERE "id" = (\d+) AND/g)].map((m) => ({ id: Number(m[2]), nombre: m[1].replace(/''/g, "'") }));
    const nuevos = [...sql.matchAll(/^\s+\((\d+), '((?:[^']|'')+)'\)/gm)].map((m) => ({ id: Number(m[1]), nombre: m[2].replace(/''/g, "'") }));
    expect(renombres).toHaveLength(10);
    expect(nuevos).toHaveLength(37);
    const deMigracion = [...renombres, ...nuevos].sort((a, b) => a.id - b.id);
    const deCodigo = CATALOGO_TIPOS_DOCUMENTO.map(({ id, nombre }) => ({ id, nombre })).sort((a, b) => a.id - b.id);
    expect(deMigracion).toEqual(deCodigo);
    expect(nuevos.every((n) => n.id >= 18)).toBe(true);
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).toContain('setval(');
    expect(sql).not.toMatch(/DELETE|DROP|ALTER TABLE/i);
  });
});
