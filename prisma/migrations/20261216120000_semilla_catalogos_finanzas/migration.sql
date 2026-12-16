-- Semilla de catálogos de Finanzas (19 filas en 6 tablas). Aditiva e idempotente.
-- Sin IDs explícitos: los autogenera cada base. Solo inserta lo que falta, por nombre
-- (por codigo_folio en servicios). No modifica filas existentes (orden, activo, descripción).
-- No siembra usuarios, clientes, contratos, contadores de folios ni datos operativos.
BEGIN;

-- Si una base trae filas con IDs explícitos y su secuencia quedó atrás, se avanza (nunca se retrocede)
-- para que los nuevos autogenerados no choquen con la llave primaria.
DO $$
DECLARE
  tabla text;
  secuencia text;
  maximo bigint;
  ultimo bigint;
BEGIN
  FOREACH tabla IN ARRAY ARRAY['servicios','estados_contratos','formas_pago','tipos_cobro','tipos_venta','estados_prenomina'] LOOP
    secuencia := pg_get_serial_sequence(format('%I', tabla), 'id');
    EXECUTE format('SELECT COALESCE(MAX(id), 0) FROM %I', tabla) INTO maximo;
    EXECUTE format('SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM %s', secuencia) INTO ultimo;
    IF maximo > ultimo THEN
      PERFORM setval(secuencia, maximo, true);
    END IF;
  END LOOP;
END $$;

-- servicios: se identifica por codigo_folio (único, restringido a APD/M10/M40/M40R).
INSERT INTO "servicios" ("nombre", "codigo_folio", "activo")
SELECT v.nombre, v.codigo_folio, true
FROM (VALUES
  ('APD', 'APD'),
  ('Modalidad 10', 'M10'),
  ('Modalidad 40', 'M40'),
  ('M40 Retroactiva', 'M40R')
) AS v(nombre, codigo_folio)
WHERE NOT EXISTS (SELECT 1 FROM "servicios" s WHERE s."codigo_folio" = v.codigo_folio)
ON CONFLICT DO NOTHING;

-- estados_contratos: solo los que usa el código (Activo al crear; Finalizado y Cancelado al cambiar de estado).
INSERT INTO "estados_contratos" ("nombre", "orden")
SELECT v.nombre, v.orden
FROM (VALUES
  ('Activo', 3::smallint),
  ('Finalizado', 4::smallint),
  ('Cancelado', 5::smallint)
) AS v(nombre, orden)
WHERE NOT EXISTS (SELECT 1 FROM "estados_contratos" e WHERE e."nombre" = v.nombre)
ON CONFLICT DO NOTHING;

INSERT INTO "formas_pago" ("nombre", "activo")
SELECT v.nombre, true
FROM (VALUES
  ('Transferencia bancaria'),
  ('Efectivo'),
  ('Depósito bancario')
) AS v(nombre)
WHERE NOT EXISTS (SELECT 1 FROM "formas_pago" f WHERE f."nombre" = v.nombre)
ON CONFLICT DO NOTHING;

INSERT INTO "tipos_cobro" ("nombre", "activo")
SELECT v.nombre, true
FROM (VALUES
  ('Abono'),
  ('Mensualidad'),
  ('Pago único'),
  ('Penalización')
) AS v(nombre)
WHERE NOT EXISTS (SELECT 1 FROM "tipos_cobro" t WHERE t."nombre" = v.nombre)
ON CONFLICT DO NOTHING;

INSERT INTO "tipos_venta" ("nombre", "activo")
SELECT v.nombre, true
FROM (VALUES
  ('Cambaceo'),
  ('Marketing')
) AS v(nombre)
WHERE NOT EXISTS (SELECT 1 FROM "tipos_venta" t WHERE t."nombre" = v.nombre)
ON CONFLICT DO NOTHING;

INSERT INTO "estados_prenomina" ("nombre")
SELECT v.nombre
FROM (VALUES
  ('En preparación'),
  ('Generada'),
  ('Cancelada')
) AS v(nombre)
WHERE NOT EXISTS (SELECT 1 FROM "estados_prenomina" e WHERE e."nombre" = v.nombre)
ON CONFLICT DO NOTHING;

COMMIT;
