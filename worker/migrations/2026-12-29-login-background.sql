-- 登录背景图与站点图标共用同一套 r2: 引用：本地背景图也必须是已登记且未待删的 R2 对象。
DROP TRIGGER IF EXISTS prevent_pending_site_icon_insert;
DROP TRIGGER IF EXISTS prevent_pending_site_icon_update;

CREATE TRIGGER prevent_pending_site_icon_insert
BEFORE INSERT ON site_settings
WHEN NEW.setting_key IN ('site_icon_url', 'site_login_bg_url')
  AND NEW.setting_value GLOB 'r2:*'
  AND NOT EXISTS (
    SELECT 1
    FROM uploaded_files
    WHERE object_key = substr(NEW.setting_value, 4)
      AND NOT EXISTS (
        SELECT 1 FROM pending_r2_delete
        WHERE pending_r2_delete.object_key = uploaded_files.object_key
      )
  )
BEGIN
  SELECT RAISE(ABORT, 'r2_local_object_unavailable');
END;

CREATE TRIGGER prevent_pending_site_icon_update
BEFORE UPDATE OF setting_value ON site_settings
WHEN NEW.setting_key IN ('site_icon_url', 'site_login_bg_url')
  AND NEW.setting_value GLOB 'r2:*'
  AND NOT EXISTS (
    SELECT 1
    FROM uploaded_files
    WHERE object_key = substr(NEW.setting_value, 4)
      AND NOT EXISTS (
        SELECT 1 FROM pending_r2_delete
        WHERE pending_r2_delete.object_key = uploaded_files.object_key
      )
  )
BEGIN
  SELECT RAISE(ABORT, 'r2_local_object_unavailable');
END;
