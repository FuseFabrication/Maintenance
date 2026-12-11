-- Applied 11 Dec 2026 (Supabase migration exception_report_speedup).
-- Build the "needs review" list once, then check each person's departments on that short list.
-- Before, the department check ran inside the exceptions view ~200,000 times (7-9 s per person, over the 8 s limit).
CREATE OR REPLACE FUNCTION public.exception_report_for(p_user uuid, p_since timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with allx as materialized (
    select e.* from public.v_exceptions e where e.review_status = 'needs_review'
  ), ex as (
    select e.* from allx e
    where public.user_can_see(p_user, e.asset_id, e.checklist_id)
      and public.report_includes(p_user, e.asset_id, e.checklist_id)
  ), fresh as (
    select * from ex where occurred_at >= p_since
  ), nd as (
    select s.* from public.v_checklist_status s
    where s.frequency = 'daily' and s.due_this_period and s.state = 'due'
      and s.asset_status not in ('down', 'retired')
      and s.title not ilike '%each day used%'
      and public.user_can_see(p_user, s.asset_id, s.checklist_id)
      and public.report_includes(p_user, s.asset_id, s.checklist_id)
  )
  select jsonb_build_object(
    'not_done', coalesce((select jsonb_agg(jsonb_build_object('asset_id', asset_id, 'asset_name', asset_name, 'department', department,
        'title', title, 'last_done_at', last_done_at) order by department, asset_id) from nd), '[]'::jsonb),
    'new', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'asset_id', asset_id, 'asset_name', asset_name, 'department', department,
        'title', title, 'frequency', frequency, 'period_start', period_start, 'occurred_at', occurred_at, 'detail', detail, 'by_name', by_name)
        order by kind, occurred_at desc) from (select * from fresh order by occurred_at desc limit 80) z), '[]'::jsonb),
    'new_total', (select count(*) from fresh),
    'older_total', (select count(*) from ex where occurred_at < p_since)
  )
$function$;
