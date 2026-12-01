BEGIN;
SET LOCAL lock_timeout='15s';
UPDATE membership_plans SET stats_days=7,stats_months=0,
 features='["Toàn bộ chức năng VIP 1 và VIP 2 như gói 7 ngày", "Chọn khung thống kê 3 ngày hoặc 7 ngày: số, giải, tỷ lệ về, miss và winrate", "Dùng thử miễn phí 3 ngày kể từ khi nhấn Dùng thử; mỗi tài khoản một lần", "Hết 3 ngày, tự khóa VIP và thống kê chi tiết nếu chưa có gói trả phí"]'::jsonb,
 updated_at=NOW() WHERE plan_key='trial';
-- Preserve existing trial start/end dates and all paid memberships.
COMMIT;
