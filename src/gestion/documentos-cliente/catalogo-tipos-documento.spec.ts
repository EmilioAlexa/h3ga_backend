import { CATALOGO_TIPOS_DOCUMENTO } from './catalogo-tipos-documento';

describe('catálogo de tipos de documento', () => {
  it('tiene las 47 filas de la matriz con ids y nombres únicos', () => {
    expect(CATALOGO_TIPOS_DOCUMENTO).toHaveLength(47);
    expect(new Set(CATALOGO_TIPOS_DOCUMENTO.map((t) => t.id)).size).toBe(47);
    expect(new Set(CATALOGO_TIPOS_DOCUMENTO.map((t) => t.nombre)).size).toBe(47);
  });

  it('los nombres no tienen espacios dobles ni sobrantes, ni mayúsculas dentro de una palabra', () => {
    for (const { nombre } of CATALOGO_TIPOS_DOCUMENTO) {
      expect(nombre).toBe(nombre.trim());
      expect(nombre).not.toMatch(/\s{2,}/);
      expect(nombre).not.toMatch(/\p{Ll}\p{Lu}/u);
    }
  });

  it('corrige las erratas del Excel (Solicitud, depósito)', () => {
    const nombres = CATALOGO_TIPOS_DOCUMENTO.map((t) => t.nombre);
    expect(nombres).toContain('Solicitud de corrección de datos (IMSS-OS-012)');
    expect(nombres).toContain('Comprobante depósito bancario');
    expect(nombres.join('|')).not.toMatch(/SolIcitud|despósito/);
  });
});
