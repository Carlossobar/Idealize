-- Revierte 0002_corridas.

DROP TRIGGER IF EXISTS runs_updated_at ON runs;
DROP TABLE IF EXISTS runs;
