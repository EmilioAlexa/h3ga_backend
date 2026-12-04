import { BadRequestException } from '@nestjs/common';
import { COLUMNAS_PERMITIDAS, ENUMS_PERMITIDOS, identificador, LISTAS_F1, MAX_ELEMENTOS, TABLAS_PERMITIDAS, validarElementos } from './listas-f1';

const NUL = String.fromCharCode(0);
const claves = Object.keys(LISTAS_F1);

describe('lista blanca del motor de listas', () => {
  it('hay 11 listas con las claves de las rutas de Isaac', () => {
    expect(claves.sort()).toEqual(
      [
        'conveniencia-retroactivo', 'criterios-modalidad-10', 'criterios-modalidad-40', 'documentos', 'estrategias-recomendadas', 'inconsistencias-generales',
        'objetivos', 'objetivos-modalidad-10', 'objetivos-modalidad-40', 'recuperacion-evidencias', 'recuperacion-gestiones',
      ].sort(),
    );
  });

  it('cada tabla y cada columna de cada definición está en la lista blanca (y no sobran tablas)', () => {
    const tablas = new Set<string>();
    for (const def of Object.values(LISTAS_F1)) {
      tablas.add(def.tabla);
      expect(TABLAS_PERMITIDAS.has(def.tabla)).toBe(true);
      expect(COLUMNAS_PERMITIDAS.has(def.columnaDueno)).toBe(true);
      if (def.columnaCatalogo) expect(COLUMNAS_PERMITIDAS.has(def.columnaCatalogo)).toBe(true);
      for (const c of def.campos) {
        expect(COLUMNAS_PERMITIDAS.has(c.nombre)).toBe(true);
        if (c.tipoEnum) expect(ENUMS_PERMITIDOS.has(c.tipoEnum)).toBe(true);
      }
    }
    expect([...tablas].sort()).toEqual([...TABLAS_PERMITIDAS].sort());
  });

  it('identificador rechaza todo lo que no está en la lista blanca, incluidos intentos de inyección', () => {
    for (const mal of ['clientes', 'usuarios', 'diagnostico_objetivos; DROP TABLE clientes', 'diagnostico_objetivos --', '', ' diagnostico_objetivos', 'DIAGNOSTICO_OBJETIVOS', 'diagnostico_objetivos"', 'x', '1=1', '*', 'ctid']) {
      expect(() => identificador(mal, TABLAS_PERMITIDAS)).toThrow('fuera de la lista blanca');
    }
    expect(identificador('diagnostico_objetivos', TABLAS_PERMITIDAS)).toBe('diagnostico_objetivos');
    expect(() => identificador('cumplimiento_criterio; x', ENUMS_PERMITIDOS)).toThrow();
    expect(() => identificador('password_hash', COLUMNAS_PERMITIDAS)).toThrow();
  });

  it('las definiciones están congeladas: no se pueden agregar listas en ejecución', () => {
    expect(Object.isFrozen(LISTAS_F1)).toBe(true);
    expect(() => {
      (LISTAS_F1 as Record<string, unknown>).otra = {};
    }).toThrow();
  });
});

describe('validarElementos', () => {
  const objetivos = LISTAS_F1['objetivos'];
  const documentos = LISTAS_F1['documentos'];
  const m40 = LISTAS_F1['criterios-modalidad-40'];
  const m10 = LISTAS_F1['criterios-modalidad-10'];
  const conveniencia = LISTAS_F1['conveniencia-retroactivo'];
  const mal = (def: typeof objetivos, items: unknown) => expect(() => validarElementos(def, items)).toThrow(BadRequestException);

  it('[] es válido y deja la lista vacía', () => {
    expect(validarElementos(objetivos, [])).toEqual([]);
  });

  it('catálogo: exige un entero positivo de smallint, sin repetidos, y detalle_otro opcional recortado', () => {
    expect(validarElementos(objetivos, [{ objetivo_id: 1 }, { objetivo_id: 2, detalle_otro: '  Otro  ' }])).toEqual([
      { objetivo_id: 1, detalle_otro: null },
      { objetivo_id: 2, detalle_otro: 'Otro' },
    ]);
    for (const id of [0, -1, 1.5, '1', null, undefined, 32768, NaN]) mal(objetivos, [{ objetivo_id: id }]);
    mal(objetivos, [{ objetivo_id: 1 }, { objetivo_id: 1 }]);
    mal(objetivos, [{}]);
  });

  it('rechaza lo que no es lista, elementos que no son objeto, campos extra y listas de más de 100', () => {
    for (const items of [undefined, null, {}, 'x', 5]) mal(objetivos, items);
    for (const item of [null, 'x', 5, [], [1]]) mal(objetivos, [item]);
    mal(objetivos, [{ objetivo_id: 1, otro: 1 }]);
    mal(objetivos, [{ objetivo_id: 1, diagnostico_id: 'x' }]);
    mal(objetivos, Array.from({ length: MAX_ELEMENTOS + 1 }, (_, i) => ({ objetivo_id: i + 1 })));
    expect(validarElementos(objetivos, Array.from({ length: MAX_ELEMENTOS }, (_, i) => ({ objetivo_id: i + 1 })))).toHaveLength(MAX_ELEMENTOS);
  });

  it('textos: máximos por campo y NUL (400, no 500); detalle_otro hasta 1000', () => {
    expect(validarElementos(objetivos, [{ objetivo_id: 1, detalle_otro: 'x'.repeat(1000) }])).toHaveLength(1);
    mal(objetivos, [{ objetivo_id: 1, detalle_otro: 'x'.repeat(1001) }]);
    mal(objetivos, [{ objetivo_id: 1, detalle_otro: 5 }]);
    mal(objetivos, [{ objetivo_id: 1, detalle_otro: `a${NUL}b` }]);
    mal(documentos, [{ tipo_documento_id: 1, observaciones: 'x'.repeat(2001) }]);
    mal(m10, [{ criterio: 'x'.repeat(501) }]);
  });

  it('documentos: recibido booleano y observaciones opcionales', () => {
    expect(validarElementos(documentos, [{ tipo_documento_id: 3, recibido: true }])).toEqual([{ tipo_documento_id: 3, recibido: true, observaciones: null }]);
    mal(documentos, [{ tipo_documento_id: 3, recibido: 'si' }]);
  });

  it('criterios: criterio obligatorio y no vacío; M40 exige un cumplimiento válido; el enumerado lleva su tipo', () => {
    mal(m10, [{}]);
    mal(m10, [{ criterio: '   ' }]);
    expect(validarElementos(m10, [{ criterio: ' Edad ', cumple: false }])).toEqual([{ criterio: 'Edad', cumple: false, observaciones: null }]);
    mal(m40, [{ criterio: 'a' }]);
    mal(m40, [{ criterio: 'a', cumplimiento: 'tal vez' }]);
    for (const c of ['cumple', 'no_cumple', 'requiere_validar']) expect(validarElementos(m40, [{ criterio: 'a', cumplimiento: c }])).toHaveLength(1);
    expect(m40.campos.find((c) => c.nombre === 'cumplimiento')?.tipoEnum).toBe('cumplimiento_criterio');
  });

  it('conveniencia: pregunta obligatoria y respuesta booleana opcional; los criterios sí pueden repetirse', () => {
    expect(validarElementos(conveniencia, [{ pregunta: 'a' }, { pregunta: 'a', respuesta: true }])).toEqual([
      { pregunta: 'a', respuesta: null },
      { pregunta: 'a', respuesta: true },
    ]);
    mal(conveniencia, [{ respuesta: true }]);
    mal(conveniencia, [{ pregunta: 'a', respuesta: 'si' }]);
  });
});
