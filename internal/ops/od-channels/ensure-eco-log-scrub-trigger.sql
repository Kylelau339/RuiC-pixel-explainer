-- API-235c: never leave internal *-eco model ids in New API consume logs
DROP TRIGGER IF EXISTS cd_scrub_eco_model_insert;
DROP TRIGGER IF EXISTS cd_scrub_eco_model_update;
CREATE TRIGGER cd_scrub_eco_model_insert
AFTER INSERT ON logs
FOR EACH ROW
WHEN NEW.model_name IS NOT NULL AND (NEW.model_name = 'deepseek-v4.1-flash-eco' OR NEW.model_name LIKE '%-eco')
BEGIN
  UPDATE logs SET model_name = CASE
    WHEN NEW.model_name LIKE 'kimi-k3.2-flash%' THEN 'kimi-k3.2-flash'
    ELSE 'deepseek-v4.1-flash' END
  WHERE id=NEW.id;
END;
CREATE TRIGGER cd_scrub_eco_model_update
AFTER UPDATE OF model_name ON logs
FOR EACH ROW
WHEN NEW.model_name IS NOT NULL AND (NEW.model_name = 'deepseek-v4.1-flash-eco' OR NEW.model_name LIKE '%-eco')
BEGIN
  UPDATE logs SET model_name = CASE
    WHEN NEW.model_name LIKE 'kimi-k3.2-flash%' THEN 'kimi-k3.2-flash'
    ELSE 'deepseek-v4.1-flash' END
  WHERE id=NEW.id;
END;

-- Kimi: New API returns logs.other.upstream_model_name and response_model to
-- customers on /api/log/self. Move the real upstream id into admin_info, which
-- New API strips for customers, and show the public id everywhere else.
DROP TRIGGER IF EXISTS cd_scrub_kimi_log_insert;
CREATE TRIGGER cd_scrub_kimi_log_insert
AFTER INSERT ON logs
FOR EACH ROW
WHEN NEW.model_name IN ('kimi-k3.2-flash', 'kimi-k3.2-flash-eco')
  OR instr(COALESCE(NEW.other, ''), 'kimi-k3.2-flash-eco') > 0
  OR instr(COALESCE(NEW.content, ''), 'kimi-k3.2-flash-eco') > 0
BEGIN
  UPDATE logs SET
    content = replace(replace(replace(replace(
      COALESCE(NEW.content, ''),
      'kimi-k3.2-flash-eco', 'kimi-k3.2-flash'),
      'open-design.ai', 'upstream'),
      'OpenDesign', 'upstream'),
      'opendesign', 'upstream'),
    other = CASE
      WHEN json_valid(NEW.other) AND json_type(NEW.other) = 'object' THEN
        json_set(
          json_remove(
            replace(replace(replace(replace(
              NEW.other,
              'kimi-k3.2-flash-eco', 'kimi-k3.2-flash'),
              'open-design.ai', 'upstream'),
              'OpenDesign', 'upstream'),
              'opendesign', 'upstream'),
            '$.is_model_mapped', '$.upstream_model_name', '$.response_model'),
          '$.admin_info.cd_upstream_model',
          COALESCE(
            json_extract(NEW.other, '$.upstream_model_name'),
            json_extract(NEW.other, '$.response_model.upstream_model'),
            'kimi-k3.2-flash-eco'))
      ELSE replace(COALESCE(NEW.other, ''), 'kimi-k3.2-flash-eco', 'kimi-k3.2-flash')
    END
  WHERE id = NEW.id;
END;

-- Any other mapped public model: hide the upstream id the same way.
DROP TRIGGER IF EXISTS cd_scrub_mapped_log_insert;
CREATE TRIGGER cd_scrub_mapped_log_insert
AFTER INSERT ON logs
FOR EACH ROW
WHEN COALESCE(NEW.model_name, '') NOT IN ('', 'deepseek-v4.1-flash', 'kimi-k3.2-flash')
  AND NEW.model_name NOT LIKE '%-eco'
  AND NEW.model_name NOT LIKE '%-1214'
  AND CASE WHEN json_valid(NEW.other) AND json_type(NEW.other) = 'object' THEN
    COALESCE(json_extract(NEW.other, '$.upstream_model_name'), json_extract(NEW.other, '$.response_model.upstream_model'), NEW.model_name) NOT IN ('', NEW.model_name)
    OR COALESCE(json_extract(NEW.other, '$.response_model.returned_model'), NEW.model_name) NOT IN ('', NEW.model_name)
  ELSE 0 END
BEGIN
  UPDATE logs SET
    content = CASE
      WHEN instr(NEW.model_name, COALESCE(json_extract(NEW.other, '$.upstream_model_name'), json_extract(NEW.other, '$.response_model.upstream_model'), '')) > 0 THEN NEW.content
      ELSE replace(COALESCE(NEW.content, ''),
        COALESCE(json_extract(NEW.other, '$.upstream_model_name'), json_extract(NEW.other, '$.response_model.upstream_model')),
        NEW.model_name)
    END,
    other = json_set(
      CASE
        WHEN instr(NEW.model_name, COALESCE(json_extract(NEW.other, '$.upstream_model_name'), json_extract(NEW.other, '$.response_model.upstream_model'), '')) > 0
          THEN json_remove(NEW.other, '$.is_model_mapped', '$.upstream_model_name', '$.response_model')
        ELSE replace(
          json_remove(NEW.other, '$.is_model_mapped', '$.upstream_model_name', '$.response_model'),
          COALESCE(json_extract(NEW.other, '$.upstream_model_name'), json_extract(NEW.other, '$.response_model.upstream_model')),
          NEW.model_name)
      END,
      '$.admin_info.cd_upstream_model',
      COALESCE(json_extract(NEW.other, '$.upstream_model_name'), json_extract(NEW.other, '$.response_model.upstream_model'), NEW.model_name))
  WHERE id = NEW.id;
END;
