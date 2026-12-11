-- Applied 11 Dec 2026 (Supabase migration security_tidy_rls_review).
-- 1. v_exceptions runs with the signed-in user's rights, like v_checklist_status and v_missed_computed already do.
alter view public.v_exceptions set (security_invoker = true);

-- 2. Trigger-only functions: nobody needs to call them directly. Triggers still fire as before.
revoke execute on function public.outside_record_sets_due() from public, anon, authenticated;
revoke execute on function public.queue_alert_inspection() from public, anon, authenticated;
revoke execute on function public.queue_alert_problem() from public, anon, authenticated;
revoke execute on function public.queue_alert_status() from public, anon, authenticated;

-- 3. sup_can_see: signed-in users only (the exception-review rules use it).
revoke execute on function public.sup_can_see(text, uuid) from public, anon;
grant execute on function public.sup_can_see(text, uuid) to authenticated;

-- 4. Fixed search path on trigger / yearly helper functions.
--    Left alone on purpose: shop_today, shop_date, is_workday, period_start, period_end, check_due_date.
--    They run thousands of times inside the missed-check views, and a fixed search path stops Postgres inlining them.
alter function public.stamp_now() set search_path = public;
alter function public.fill_check_record() set search_path = public;
alter function public.profiles_sync_maintenance() set search_path = public;
alter function public.easter_sunday(integer) set search_path = public;
alter function public.rule_holidays(integer) set search_path = public;
