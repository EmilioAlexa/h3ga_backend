-- Semilla de catálogos de Finanzas (19 filas en 6 tablas). Aditiva e idempotente.
-- Sin IDs explícitos: los autogenera cada base. Solo inserta lo que falta, por nombre
-- (por codigo_folio en servicios). No modifica filas existentes (orden, activo, descripción).
-- No siembra usuarios, clientes, contratos, contadores de folios ni datos operativos.
-- Falla de forma visible ante conflictos en servicios y, al terminar, si faltan catálogos esenciales.

-- Conflicto visible en servicios: si un servicio de la semilla ya existe con otro codigo_folio, o un codigo_folio
-- esperado ya lo usa un servicio con otro nombre, la migración falla y no modifica ni omite esa fila.
DO $$
DECLARE
  esperado record;
  fila record;
BEGIN
  FOR esperado IN
    SELECT * FROM (VALUES
      ('APD', 'APD'),
      ('Modalidad 10', 'M10'),
      ('Modalidad 40', 'M40'),
      ('M40 Retroactiva', 'M40R')
    ) AS v(nombre, codigo_folio)
  LOOP
    SELECT s."id", s."codigo_folio" INTO fila
    FROM "servicios" s
    WHERE s."nombre" = esperado.nombre AND s."codigo_folio" IS DISTINCT FROM esperado.codigo_folio;
    IF FOUND THEN
      RAISE EXCEPTION 'Semilla de Finanzas: el servicio "%" (id %) ya existe con codigo_folio %, pero se esperaba "%". Corrija esa fila manualmente y vuelva a migrar; la migración no la modifica ni la omite.',
        esperado.nombre, fila.id, COALESCE('"' || fila.codigo_folio || '"', 'vacío (NULL)'), esperado.codigo_folio;
    END IF;

    SELECT s."id", s."nombre" INTO fila
    FROM "servicios" s
    WHERE s."codigo_folio" = esperado.codigo_folio AND s."nombre" <> esperado.nombre;
    IF FOUND THEN
      RAISE EXCEPTION 'Semilla de Finanzas: el codigo_folio "%" ya está asignado al servicio "%" (id %), pero se esperaba el servicio "%". Corrija esa fila manualmente y vuelva a migrar; la migración no la modifica ni la omite.',
        esperado.codigo_folio, fila.nombre, fila.id, esperado.nombre;
    END IF;
  END LOOP;
END $$;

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

-- Comprobación final: los catálogos esenciales (los de esta semilla y los que instalan migraciones anteriores)
-- deben quedar completos. Se juzga por nombre (por codigo_folio y nombre en servicios); que una fila esté inactiva
-- o con otro orden no es un problema. Incompatibilidades mínimas: servicio con otro código y remanente activo
-- distinto de Empresa o repetido.
DO $$
DECLARE
  problemas text[] := ARRAY[]::text[];
  esperado record;
  existe boolean;
  remanentes text[];
BEGIN
  FOR esperado IN
    SELECT * FROM (VALUES
      ('servicios', 'APD'), ('servicios', 'Modalidad 10'), ('servicios', 'Modalidad 40'), ('servicios', 'M40 Retroactiva')
    ) AS v(tabla, nombre)
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM "servicios" s
      WHERE s."nombre" = esperado.nombre
        AND s."codigo_folio" = CASE esperado.nombre
          WHEN 'APD' THEN 'APD' WHEN 'Modalidad 10' THEN 'M10'
          WHEN 'Modalidad 40' THEN 'M40' ELSE 'M40R' END
    ) INTO existe;
    IF NOT existe THEN
      problemas := problemas || format('servicios: falta "%s" con su codigo_folio esperado', esperado.nombre);
    END IF;
  END LOOP;

  FOR esperado IN
    SELECT * FROM (VALUES
      ('estados_contratos', 'Activo'), ('estados_contratos', 'Finalizado'), ('estados_contratos', 'Cancelado'),
      ('formas_pago', 'Transferencia bancaria'), ('formas_pago', 'Efectivo'), ('formas_pago', 'Depósito bancario'),
      ('tipos_cobro', 'Abono'), ('tipos_cobro', 'Mensualidad'), ('tipos_cobro', 'Pago único'), ('tipos_cobro', 'Penalización'),
      ('tipos_venta', 'Cambaceo'), ('tipos_venta', 'Marketing'),
      ('estados_prenomina', 'En preparación'), ('estados_prenomina', 'Generada'), ('estados_prenomina', 'Cancelada'),
      ('roles', 'administrador'), ('roles', 'administrador financiero'), ('roles', 'asesor'), ('roles', 'auxiliar administrativo'),
      ('estados_pago', 'Pendiente de revisión financiera'), ('estados_pago', 'Rechazado'), ('estados_pago', 'Pendiente de autorización'),
      ('estados_pago', 'Validado'), ('estados_pago', 'Cancelado'),
      ('tipos_evidencia_pago', 'Comprobante de efectivo'), ('tipos_evidencia_pago', 'Comprobante bancario'), ('tipos_evidencia_pago', 'Comprobante de cheque'),
      ('estados_pago_programado', 'Pendiente'), ('estados_pago_programado', 'Cubierto'), ('estados_pago_programado', 'Vencido'), ('estados_pago_programado', 'Cancelado'),
      ('conceptos_dispersion', 'Asesor'), ('conceptos_dispersion', 'Director'), ('conceptos_dispersion', 'Gerente'), ('conceptos_dispersion', 'IMSS'),
      ('conceptos_dispersion', 'Referidor'), ('conceptos_dispersion', 'Bróker'), ('conceptos_dispersion', 'Empresa'), ('conceptos_dispersion', 'Otro'),
      ('estados_comisiones', 'Pendiente de dispersión'), ('estados_comisiones', 'Dispersada'),
      ('estados_corte', 'En preparación'), ('estados_corte', 'Abierto'), ('estados_corte', 'Cerrado'), ('estados_corte', 'Cancelado')
    ) AS v(tabla, nombre)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE "nombre" = $1)', esperado.tabla) INTO existe USING esperado.nombre;
    IF NOT existe THEN
      problemas := problemas || format('%s: falta "%s"', esperado.tabla, esperado.nombre);
    END IF;
  END LOOP;

  SELECT COALESCE(array_agg(c."nombre" ORDER BY c."nombre"), ARRAY[]::text[]) INTO remanentes
  FROM "conceptos_dispersion" c WHERE c."es_remanente" AND c."activo";
  IF remanentes IS DISTINCT FROM ARRAY['Empresa']::text[] THEN
    problemas := problemas || format('conceptos_dispersion: debe haber exactamente un remanente activo (Empresa) y hay %s',
      CASE WHEN cardinality(remanentes) = 0 THEN 'ninguno' ELSE array_to_string(remanentes, ', ') END);
  END IF;

  IF cardinality(problemas) > 0 THEN
    RAISE EXCEPTION 'Semilla de Finanzas: la comprobación final falló. %. Revise las migraciones anteriores y el catálogo indicado antes de volver a migrar.',
      array_to_string(problemas, '; ');
  END IF;
END $$;

