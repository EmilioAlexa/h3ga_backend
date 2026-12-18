export const DB_POOL_MAX_POR_OMISION = 5;
export const DB_POOL_MAX_MINIMO = 1;
export const DB_POOL_MAX_MAXIMO = 20;

// Lee DB_POOL_MAX (tamaño máximo del pool de pg). Sin definir o vacío: 5. Debe ser un entero de 1 a 20; si no, lanza un error.
export function leerDbPoolMax(valor: string | undefined): number {
  if (valor === undefined || valor.trim() === '') {
    return DB_POOL_MAX_POR_OMISION;
  }
  const texto = valor.trim();
  const numero = Number(texto);
  if (
    !/^\d+$/.test(texto) ||
    !Number.isSafeInteger(numero) ||
    numero < DB_POOL_MAX_MINIMO ||
    numero > DB_POOL_MAX_MAXIMO
  ) {
    throw new Error(
      `DB_POOL_MAX debe ser un entero entre ${DB_POOL_MAX_MINIMO} y ${DB_POOL_MAX_MAXIMO}.`,
    );
  }
  return numero;
}
