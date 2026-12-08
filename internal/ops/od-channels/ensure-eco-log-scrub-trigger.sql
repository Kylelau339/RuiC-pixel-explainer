-- API-235c: never leave internal *-eco model ids in New API consume logs
DROP TRIGGER IF EXISTS cd_scrub_eco_model_insert;
DROP TRIGGER IF EXISTS cd_scrub_eco_model_update;
CREATE TRIGGER cd_scrub_eco_model_insert
AFTER INSERT ON logs
FOR EACH ROW
WHEN NEW.model_name IS NOT NULL AND (NEW.model_name = 'deepseek-v4.1-flash-eco' OR NEW.model_name LIKE '%-eco')
BEGIN
  UPDATE logs SET model_name='deepseek-v4.1-flash' WHERE id=NEW.id;
END;
CREATE TRIGGER cd_scrub_eco_model_update
AFTER UPDATE OF model_name ON logs
FOR EACH ROW
WHEN NEW.model_name IS NOT NULL AND (NEW.model_name = 'deepseek-v4.1-flash-eco' OR NEW.model_name LIKE '%-eco')
BEGIN
  UPDATE logs SET model_name='deepseek-v4.1-flash' WHERE id=NEW.id;
END;
