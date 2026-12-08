-- Orden de captura de las listas del F1 y de las correcciones (requiere el OK de Emilio y aviso a Gael: toca tablas ligadas a clientes).
--
-- Ninguna de estas tablas tiene fecha ni número de orden. Hasta ahora se leían "en el orden de captura" con ORDER BY ctid, pero ctid es
-- la posición física de la fila: tras borrar filas (y limpiarlas VACUUM o autovacuum) PostgreSQL reutiliza los huecos, así que una fila
-- nueva puede salir ANTES que una vieja. Esta migración agrega una columna que sí guarda el orden de inserción.
--
-- Solo agrega una columna a siete tablas; no borra ni modifica datos ni constraints existentes:
--   - orden_captura SERIAL: entero con secuencia propia (NOT NULL DEFAULT nextval). Cada fila nueva recibe el siguiente número, así que
--     el orden es el de inserción aunque se inserten varias filas en la misma transacción.
--   - Las filas que ya existen reciben su número en el orden físico actual (el mismo con el que se leían hasta hoy): el orden visible
--     no cambia al aplicar la migración.
--   - Es interna: la aplicación nunca la devuelve (el cliente Prisma la omite) y solo la usa para ordenar.
-- ADD COLUMN con un valor por omisión que no es constante reescribe la tabla (son tablas chicas) y toma un bloqueo corto.

ALTER TABLE plan_accion                         ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
ALTER TABLE periodos_inconsistencias            ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
ALTER TABLE situacion_patrimonial_hijos         ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
ALTER TABLE modalidad10_criterios               ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
ALTER TABLE modalidad40_criterios               ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
ALTER TABLE retroactivo_evaluacion_conveniencia ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
ALTER TABLE correcciones_cliente                ADD COLUMN IF NOT EXISTS orden_captura SERIAL;
