-- Daily exception report email (send time set on Admin › Email).
-- Run once in Supabase (SQL Editor > New query > paste > Run). Safe to run again.
-- Builds on the email tables and the notify function that are already in place.
-- It does NOT turn email on: that's the switch on Admin > Email.

-- Send time: set on Admin › Email (America/New_York); first set up for 11:30.
alter table public.email_settings add column if not exists digest_minute int not null default 30;
alter table public.email_settings drop constraint if exists email_settings_digest_minute_chk;
alter table public.email_settings add constraint email_settings_digest_minute_chk check (digest_minute between 0 and 59);
update public.email_settings set digest_hour = 11, digest_minute = 30 where id = 1;

-- Admins: the department boxes on Admin > Logins (same as supervisors) narrow their exception email.
-- None ticked = whole plant. What admins see on the site is unchanged.
create or replace function public.report_includes(p_user uuid, p_asset text, p_checklist uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when pr.role = 'admin' and (coalesce(cardinality(pr.departments), 0) > 0 or pr.maintenance_all) then
        exists (select 1 from public.assets a where a.id = p_asset and a.department = any(pr.departments))
        or exists (select 1 from public.asset_departments d where d.asset_id = p_asset and d.department = any(pr.departments))
        or (pr.maintenance_all and p_checklist is not null and exists (
              select 1 from public.checklists c where c.id = p_checklist and c.assigned_group = 'maintenance'))
      else true end
    from public.profiles pr where pr.user_id = p_user), true)
$$;
revoke all on function public.report_includes(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.report_includes(uuid, text, uuid) to service_role;

-- Everything one person's report needs, limited to what they can see on the site:
--   not_done    – today's daily checks with no check or skip yet ("each day used" checks
--                 and down machines left out)
--   new         – exceptions needing review that came up since the last report
--   older_total – exceptions from before that which are still waiting for review
create or replace function public.exception_report_for(p_user uuid, p_since timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  with ex as (
    select e.* from public.v_exceptions e
    where e.review_status = 'needs_review' and public.user_can_see(p_user, e.asset_id, e.checklist_id)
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
$$;
revoke all on function public.exception_report_for(uuid, timestamptz) from public, anon, authenticated;

-- Check every 15 minutes on weekdays. The notify function only sends once a day,
-- at or after the report time set on Admin › Email, so daylight saving time doesn't move it.
select cron.unschedule('email-digest') where exists (select 1 from cron.job where jobname = 'email-digest');
select cron.schedule('email-digest', '*/15 * * * 1-5', $c$select public.notify_call('digest')$c$);

-- The notify function runs as service_role, which this project doesn't grant table access by default.
grant select on public.profiles, public.holidays, public.assets, public.checklists to service_role;
grant execute on function public.exception_report_for(uuid, timestamptz) to service_role;
grant execute on function public.email_recipients(text, text, uuid) to service_role;
grant execute on function public.notify_check_secret(text) to service_role;


-- ---------------------------------------------------------------------------
-- Logins boxes (same for admins and supervisors): Everything + departments.
-- Maintenance ticked = Maintenance-dept machines + maintenance-assigned checks in every department.
-- Nothing ticked = nothing. Applied in Supabase as migration "logins_everything_and_maintenance_box":
--   * profiles.all_departments boolean
--   * trigger profiles_sync_maintenance keeps maintenance_all = ('Maintenance' = any(departments))
--   * user_can_see(): supervisors with all_departments see everything
--   * report_includes(p_user, p_asset, p_checklist): admins limited to their boxes; nothing ticked = nothing
--   * email_recipients() also returns all_departments
-- See the migration in Supabase (Database > Migrations) for the full SQL.
