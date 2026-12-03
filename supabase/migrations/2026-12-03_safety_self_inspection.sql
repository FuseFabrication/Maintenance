-- Monthly OSHA Self-Inspection (supervisors, one per department, owned by Building Safety).
-- Run once in Supabase (SQL Editor > New query > paste > Run), BEFORE the site update goes live.
-- Adds:
--   * checklists.due_rule ('third_thursday'): due by the 3rd Thursday of the month instead of month end
--   * 'yesnona' answer type (Yes / No / N/A; N/A counts as passing)
--   * inspection_drafts: "Save and finish later"
--   * create_self_inspection(dept): admin button that copies the form to a department
--   * the first three: Welding, Machine Shop, Pre-Fab (Rev 1, approved by Mike Lamarca)
--   * a Monday email run for the due notice and reminder

-- 1. Due rule and N/A answer type ------------------------------------------------
alter table public.checklists add column if not exists due_rule text;
alter table public.checklists drop constraint if exists checklists_due_rule_check;
alter table public.checklists add constraint checklists_due_rule_check check (due_rule is null or due_rule in ('third_thursday'));

-- assigned_group is worked out from group_override; 'supervisor' marks checks done by department supervisors.
alter table public.checklists drop constraint if exists checklists_group_override_check;
alter table public.checklists add constraint checklists_group_override_check check (group_override in ('floor','maintenance','supervisor'));

alter table public.checklist_items drop constraint if exists checklist_items_input_type_check;
alter table public.checklist_items add constraint checklist_items_input_type_check check (input_type in ('yesno','number','yesnona'));

-- The date a period's check is due by. Without a rule it's the last day of the period (as before).
create or replace function public.check_due_date(freq text, rule text, start_d date)
returns date language sql immutable as $$
  select case
    when rule = 'third_thursday' then
      (date_trunc('month', start_d)::date + ((4 - extract(dow from date_trunc('month', start_d))::int + 7) % 7) + 14)
    else public.period_end(freq, start_d)
  end
$$;

-- 2. Status view: due_by follows the rule; due_rule added at the end -----------------
create or replace view public.v_checklist_status with (security_invoker = true) as
 WITH base AS (
         SELECT c.id, c.asset_id, c.frequency, c.title, c.doc_id, c.revision, c.effective_date, c.approved_by,
            c.est_minutes, c.active, c.created_at, c.due_rule,
            a.name AS asset_name, a.department, a.status AS asset_status,
            period_start(c.frequency, shop_today()) AS cur_start
           FROM checklists c JOIN assets a ON a.id = c.asset_id
          WHERE c.active AND a.status <> 'retired'::text
        )
 SELECT b.id AS checklist_id, b.asset_id, b.asset_name, b.department, b.asset_status, b.frequency, b.title, b.doc_id,
    b.revision, b.approved_by, b.effective_date,
    b.cur_start AS period_start,
    check_due_date(b.frequency, b.due_rule, b.cur_start) AS due_by,
    ((b.frequency <> 'daily'::text) OR is_workday(shop_today())) AS due_this_period,
    i.performed_at AS done_at, i.performed_by AS done_by, i.result AS done_result,
    s.created_at AS skipped_at, s.reported_by AS skipped_by, s.reason AS skip_reason,
    li.performed_at AS last_done_at, li.performed_by AS last_done_by,
        CASE
            WHEN i.id IS NOT NULL THEN 'done'::text
            WHEN s.id IS NOT NULL THEN 'skipped'::text
            WHEN b.frequency = 'daily'::text AND NOT is_workday(shop_today()) THEN 'not_due'::text
            ELSE 'due'::text
        END AS state,
    b.due_rule
   FROM base b
     LEFT JOIN LATERAL ( SELECT x.id, x.performed_by, x.performed_at, x.result FROM inspections x
          WHERE x.checklist_id = b.id AND x.period_start = b.cur_start ORDER BY x.performed_at DESC LIMIT 1) i ON true
     LEFT JOIN LATERAL ( SELECT x.id, x.reported_by, x.created_at, x.reason FROM skips x
          WHERE x.checklist_id = b.id AND x.period_start = b.cur_start ORDER BY x.created_at DESC LIMIT 1) s ON true
     LEFT JOIN LATERAL ( SELECT x.performed_by, x.performed_at FROM inspections x
          WHERE x.checklist_id = b.id ORDER BY x.performed_at DESC LIMIT 1) li ON true;

-- 3. Missed checks: a check with a due rule is missed the day after its due date,
--    even though its month isn't over yet. Everything else is unchanged.
create or replace view public.v_missed_computed with (security_invoker = true) as
 WITH win AS (
         SELECT (shop_today() - 180) AS from_d, shop_today() AS today
        ), active_cl AS (
         SELECT c_1.id, c_1.asset_id, c_1.frequency, c_1.title, c_1.created_at, c_1.due_rule,
            a.name AS asset_name, a.department, a.status AS asset_status,
            ( SELECT shop_date(max(sc.created_at)) FROM status_changes sc
                  WHERE sc.asset_id = a.id AND sc.new_status = 'down'::text) AS down_since
           FROM checklists c_1 JOIN assets a ON a.id = c_1.asset_id
          WHERE c_1.active AND a.status <> 'retired'::text
        ), periods AS (
         SELECT c_1.id AS checklist_id, (p_1.p)::date AS period_start
           FROM active_cl c_1, win,
            LATERAL generate_series(
                (period_start(c_1.frequency, GREATEST(shop_date(c_1.created_at), win.from_d)))::timestamp with time zone,
                (CASE WHEN c_1.due_rule IS NOT NULL
                       AND win.today > check_due_date(c_1.frequency, c_1.due_rule, period_start(c_1.frequency, win.today))
                      THEN period_start(c_1.frequency, win.today)
                      ELSE period_start(c_1.frequency, win.today) - 1 END)::timestamp with time zone,
                CASE c_1.frequency
                    WHEN 'daily'::text THEN '1 day'::interval
                    WHEN 'semiweekly'::text THEN '1 day'::interval
                    WHEN 'weekly'::text THEN '7 days'::interval
                    WHEN 'monthly'::text THEN '1 mon'::interval
                    WHEN 'semiannual'::text THEN '6 mons'::interval
                    WHEN 'quarterly'::text THEN '3 mons'::interval
                    WHEN 'biweekly'::text THEN '14 days'::interval
                    WHEN 'triennial'::text THEN '3 years'::interval
                    ELSE '1 year'::interval
                END) p_1(p)
          WHERE (p_1.p)::date >= shop_date(c_1.created_at)
            AND (c_1.frequency <> 'daily'::text OR is_workday((p_1.p)::date))
            AND (c_1.frequency <> 'semiweekly'::text OR (p_1.p)::date = period_start('semiweekly'::text, (p_1.p)::date))
            -- a check with a due rule that was added after its period's due date isn't missed for that period
            AND (c_1.due_rule IS NULL OR shop_date(c_1.created_at) <= check_due_date(c_1.frequency, c_1.due_rule, (p_1.p)::date))
        )
 SELECT ((('missed:'::text || c.id) || ':'::text) || p.period_start) AS exception_key,
    c.asset_id, c.asset_name, c.department, c.id AS checklist_id, c.title, c.frequency, p.period_start,
    (check_due_date(c.frequency, c.due_rule, p.period_start))::timestamp with time zone AS occurred_at
   FROM periods p JOIN active_cl c ON c.id = p.checklist_id
  WHERE NOT (EXISTS ( SELECT 1 FROM inspections i WHERE i.checklist_id = p.checklist_id AND i.period_start = p.period_start))
    AND NOT (EXISTS ( SELECT 1 FROM skips s WHERE s.checklist_id = p.checklist_id AND s.period_start = p.period_start))
    AND NOT (c.asset_status = 'down'::text AND c.down_since IS NOT NULL AND p.period_start >= c.down_since);

-- 4. Save and finish later ------------------------------------------------------
create table if not exists public.inspection_drafts (
  checklist_id uuid not null references public.checklists(id) on delete cascade,
  period_start date not null,
  answers      jsonb not null default '{}'::jsonb,   -- {"seq": {"response": "yes|no|na", "note": "..."}}
  area         text not null default '',
  notes        text not null default '',
  saved_by     text not null default '',
  saved_at     timestamptz not null default now(),
  user_id      uuid default auth.uid(),
  primary key (checklist_id, period_start)
);
alter table public.inspection_drafts enable row level security;
drop policy if exists "drafts read" on public.inspection_drafts;
create policy "drafts read" on public.inspection_drafts for select to authenticated using (public.is_supervisor());
drop policy if exists "drafts write" on public.inspection_drafts;
create policy "drafts write" on public.inspection_drafts for all to authenticated using (public.is_supervisor()) with check (public.is_supervisor());
grant select, insert, update, delete on public.inspection_drafts to authenticated;
grant select on public.inspection_drafts, public.asset_departments, public.inspections, public.people to service_role;

-- 5. Admin: add the self-inspection to a department ---------------------------------
-- Copies the newest self-inspection form (items, revision, approver). Building Safety is the owner,
-- the department is a shared department, so its supervisor sees it. Returns the new asset id.
create or replace function public.create_self_inspection(p_department text)
returns text language plpgsql security definer set search_path = public as $$
declare
  src public.checklists; code text; aid text; n int := 1; cid uuid;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'Only admins can add a self-inspection'; end if;
  if not exists (select 1 from public.departments where name = p_department) then raise exception 'No department named %', p_department; end if;
  if p_department = 'Building Safety' then raise exception 'Building Safety owns the self-inspection and does not get its own'; end if;
  if exists (select 1 from public.assets a join public.asset_departments d on d.asset_id = a.id
             where a.asset_type = 'Safety Self-Inspection' and a.status <> 'retired' and d.department = p_department) then
    raise exception '% already has a self-inspection', p_department;
  end if;
  select c.* into src from public.checklists c join public.assets a on a.id = c.asset_id
   where a.asset_type = 'Safety Self-Inspection' and c.due_rule = 'third_thursday' and c.active
   order by c.revision desc, c.created_at desc limit 1;
  if not found then raise exception 'No self-inspection form to copy yet'; end if;
  code := upper(left(regexp_replace(p_department, '[^A-Za-z]', '', 'g'), 3));
  aid := 'FUSE-SSI-' || code;
  while exists (select 1 from public.assets where id = aid) loop n := n + 1; aid := 'FUSE-SSI-' || code || n; end loop;
  insert into public.assets (id, name, department, location, asset_type, criticality, osha, loto, cert_required, status, notes)
  values (aid, 'Monthly OSHA Self-Inspection – ' || p_department, 'Building Safety', p_department, 'Safety Self-Inspection', 'High', true, false, false, 'running',
          'Monthly safety self-inspection done by the ' || p_department || ' supervisor. Due by the 3rd Thursday of each month. Owned by Building Safety.');
  insert into public.asset_departments (asset_id, department) values (aid, p_department);
  insert into public.checklists (asset_id, frequency, title, doc_id, revision, effective_date, approved_by, est_minutes, active, group_override, due_rule)
  values (aid, 'monthly', 'Monthly OSHA Self-Inspection – ' || p_department, 'CL-SSI-' || substr(aid, 10) || '-M', src.revision, shop_today(),
          src.approved_by, src.est_minutes, true, 'supervisor', 'third_thursday')
  returning id into cid;
  insert into public.checklist_items (checklist_id, seq, area, prompt, criteria, input_type, unit, min_value, max_value, manual_refs, pass_answer)
  select cid, seq, area, prompt, criteria, input_type, unit, min_value, max_value, manual_refs, pass_answer
    from public.checklist_items where checklist_id = src.id;
  insert into public.checklist_revisions (checklist_id, revision, title, items, change_note, approved_by, effective_date)
  select cid, src.revision, 'Monthly OSHA Self-Inspection – ' || p_department,
         jsonb_agg(jsonb_build_object('seq', seq, 'area', area, 'prompt', prompt, 'criteria', criteria, 'input_type', input_type, 'pass_answer', pass_answer, 'manual_refs', manual_refs) order by seq),
         'Copied from ' || src.doc_id || ' Rev ' || src.revision || ' for ' || p_department, src.approved_by, shop_today()
    from public.checklist_items where checklist_id = cid;
  return aid;
end $$;
revoke all on function public.create_self_inspection(text) from public, anon;
grant execute on function public.create_self_inspection(text) to authenticated;

-- Who supervises each department (names only), for the self-inspection page. Supervisors and admins only.
create or replace function public.self_inspection_supervisors()
returns table(name text, departments text[]) language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p.display_name, ''), p.login_id), p.departments
  from public.profiles p
  where public.is_supervisor() and p.role = 'supervisor'
    and not exists (select 1 from public.people pe where lower(pe.employee_number) = lower(p.login_id) and pe.active = false)
  order by 1
$$;
revoke all on function public.self_inspection_supervisors() from public, anon;
grant execute on function public.self_inspection_supervisors() to authenticated;

-- 6. The form (Rev 1, from Fuse_Monthly_OSHA_Self_Inspection.docx, typos fixed) and the first three departments ----
do $seed$
declare cid uuid; items jsonb := $items$[{"area": "A. Walking-Working Surfaces", "prompt": "Aisles established and clear"}, {"area": "A. Walking-Working Surfaces", "prompt": "No tripping hazards present"}, {"area": "A. Walking-Working Surfaces", "prompt": "Floors even (no holes or cracks)"}, {"area": "A. Walking-Working Surfaces", "prompt": "Rugs and Work mats secure"}, {"area": "A. Walking-Working Surfaces", "prompt": "Floors free of contaminants. Water, grease, cleaning products, spills, sand"}, {"area": "A. Walking-Working Surfaces", "prompt": "Adequate lighting"}, {"area": "A. Walking-Working Surfaces", "prompt": "Outside walkways, stairs, and parking areas in good repair."}, {"area": "A. Walking-Working Surfaces", "prompt": "Floor drainage is regularly inspected for patency. Grates clear of obstruction?"}, {"area": "A. Walking-Working Surfaces", "prompt": "Floor openings, wall openings, scaffolding guarded? Toe Board needed?"}, {"area": "A. Walking-Working Surfaces", "prompt": "Cones or signs used to mark obstructions or unsafe walkways?"}, {"area": "A. Walking-Working Surfaces", "prompt": "Stairways and handrails in good condition?"}, {"area": "A. Walking-Working Surfaces", "prompt": "Ladders inspected before use and maintained in good condition?"}, {"area": "A. Walking-Working Surfaces", "prompt": "Workers on elevated surfaces more than 6 ft are protected from falling by guardrails, safety net, personal fall protection system?"}, {"area": "A. Walking-Working Surfaces", "prompt": "Workers using an aerial lift are using a harness."}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Exit Doors are always free and unobstructed. Unlocked?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Exit signs visible, illuminated from a reliable source and distinctive in color?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Emergency Action Plan in place?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "EAP outlines specific evacuation routes and exits and is posted in the workplace?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Emergency lighting where provided is tested each month?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Portable fire extinguishers of the appropriate class are provided?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Fire extinguishers are provided in adequate numbers and mounted in accessible locations."}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Fire extinguishers are visually inspected monthly and recorded?"}, {"area": "B. Exit Route, Fire Hazards and EAP", "prompt": "Fire extinguishers receive an annual maintenance check, and it is recorded?"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "All extension cords are 3-wire type and in good condition - no splices or broken insulation"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Extension cords limited to ten feet in length, and only one extension cord used (not plugged into another extension cord)."}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Unused openings in electrical panel boxes are covered with plugs or plates."}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Equipment power cords in good condition - no splices or broken insulation and grounded"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Plugs in good condition - no exposed wires"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Wall outlet and junction box covers in place"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Electric circuit panels clear (at least 30 inches open area)"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Circuits not overloaded - all multiple outlet strips equipped with overload protection"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "No wires or extension cords under carpets or rugs, through doorways, or placed in other traffic areas"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Non grounding type receptacles and connectors are not used for grounding type attachment plugs?"}, {"area": "C. Electrical Hazards & Lock Out Tag Out", "prompt": "Lock Out Tag Out plan is in place?"}, {"area": "D. Compressed Gas Cylinders", "prompt": "Cylinders are clearly marked to identify their contents?"}, {"area": "D. Compressed Gas Cylinders", "prompt": "Cylinders are stored in a location where they cannot be damaged by passing or falling objects?"}, {"area": "D. Compressed Gas Cylinders", "prompt": "Valve caps in place on cylinders when not in use?"}, {"area": "D. Compressed Gas Cylinders", "prompt": "Valves are closed before cylinders are moved, when empty, and at the end of shift?"}, {"area": "D. Compressed Gas Cylinders", "prompt": "Cylinders are regularly examined for obvious signs of defects, deep rusting, and leakage?"}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Before regulators are removed, valve is closed and gas released."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Red is used for acetylene, green is used for oxygen, and black is used for inert gas and air hoses."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Grounding of machine frame and safety ground connectors of portable machines are checked frequently."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Electrodes are removed from holders when not in use."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Work and electrode lead cables are inspected frequently for wear and damage, replaced when needed"}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Power is shut off to welder when no one is in attendance."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Welding shields are used to confine heat, sparks and slag."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Adequate ventilation is provided in areas where welding or cutting is performed."}, {"area": "E. Welding, Cutting, and Brazing", "prompt": "Proper PPE and protective clothing is provided AND used for operation: Welding hood, gloves, sleeves, face shields, etc."}, {"area": "F. General Safety and Housekeeping", "prompt": "Injury reporting system in place"}, {"area": "F. General Safety and Housekeeping", "prompt": "Workplace is clean, orderly and sanitary"}, {"area": "F. General Safety and Housekeeping", "prompt": "Workers do not eat or drink in any areas where hazardous substances are present."}, {"area": "F. General Safety and Housekeeping", "prompt": "Combustible scrap, debris and waste is stored properly and promptly removed from the work area."}, {"area": "F. General Safety and Housekeeping", "prompt": "Covered metal waste cans used for oil-soaked rags, flammable/combustible liquids, paint, and spent oil/coolant."}, {"area": "F. General Safety and Housekeeping", "prompt": "Vacuuming and non-vigorous sweeping are used instead of compressed air"}, {"area": "F. General Safety and Housekeeping", "prompt": "Compressed air pressure limited to 30 psi to blow down in place of vacuuming or sweeping. Keeping dust clouds to a minimum."}, {"area": "F. General Safety and Housekeeping", "prompt": "General dilution and local exhaust ventilation systems are used to control dust, vapors, fumes, smoke, solvents, or mist generated in the workplace, where possible."}, {"area": "F. General Safety and Housekeeping", "prompt": "Clear space is maintained in front of electrical panels; minimum 3 feet in front and at least 2½ ft wide."}, {"area": "F. General Safety and Housekeeping", "prompt": "OSHA Poster is posted in a prominent location."}, {"area": "F. General Safety and Housekeeping", "prompt": "OSHA Form 300A is posted during the months of February, March and April."}, {"area": "F. General Safety and Housekeeping", "prompt": "OSHA Form 300 is used to record Work-Related Injuries and Illness. (excludes minor injuries requiring first aid)"}, {"area": "G. Hazard Communication", "prompt": "Written Plan is in place"}, {"area": "G. Hazard Communication", "prompt": "Safety Data Sheets (SDS) for each hazardous chemical in the workplace are up to date and accessible."}, {"area": "G. Hazard Communication", "prompt": "Workers know where to locate the SDS"}, {"area": "G. Hazard Communication", "prompt": "Labels are kept on containers including product identifier, signal word, hazard statement, pictogram, precautionary statement, and supplier information."}, {"area": "G. Hazard Communication", "prompt": "Workers are trained on hazard communication standards."}, {"area": "G. Hazard Communication", "prompt": "Eyewash stations and showers are provided."}, {"area": "G. Hazard Communication", "prompt": "PPE is provided and used for workers handling chemicals."}, {"area": "G. Hazard Communication", "prompt": "Workers are trained how to properly wear PPE."}, {"area": "G. Hazard Communication", "prompt": "Hazardous substances are handled in properly designated areas and exhausted booths or similar area where possible."}, {"area": "G. Hazard Communication", "prompt": "Chemicals are stored in a designated area in a fireproof cabinet."}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Written Plan in place"}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Controls in place to reduce heat stress"}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Fluids are readily available and are provided to workers."}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Workers and Supervisors can recognize signs and symptoms of heat-related injuries and illness."}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Shade or a cooled area is provided for rest and hydration breaks."}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Rest and hydration breaks provided; their length and frequency are adjusted as needed."}, {"area": "H. Heat-Related Illness Prevention", "prompt": "Supervisors have a way to contact emergency services."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Non-mobile and fixed equipment and/or machines are permanently fixed to ground."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Abrasive grinders have guards that cover the spindle, nut and flange projections."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Work rests are used and kept adjusted within 1/8 inch of the wheel."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Grinders have an on and off control switch."}, {"area": "I. Machinery and Machine Guarding", "prompt": "All hand-held grinders have appropriate power control switch configuration."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Splash guards are mounted on machinery that use coolant to prevent coolant from reaching workers."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Workers use appropriate PPE suited to the operation they are performing."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Operator and other workers in the machine area are protected from hazards created at the point of operation, ingoing nip points, rotating parts, flying chips, and sparks."}, {"area": "I. Machinery and Machine Guarding", "prompt": "All machinery and equipment are kept clean and properly maintained."}, {"area": "I. Machinery and Machine Guarding", "prompt": "A program is in place for regular safety inspections of machinery and equipment."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Clearance is provided around and between machines to allow for safe operations, set up, and servicing, material handling and waste removal."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Foot operated switches and pedals are guarded to prevent accidental actuation by a person or falling object."}, {"area": "I. Machinery and Machine Guarding", "prompt": "Emergency stop buttons are RED"}, {"area": "J. Material Handling and Storage", "prompt": "Hoisting equipment is available and used for lifting heavy objects."}, {"area": "J. Material Handling and Storage", "prompt": "Overhead and gantry cranes are periodically inspected for defects and safety concerns."}, {"area": "J. Material Handling and Storage", "prompt": "Ropes, chains, slings and hooks are inspected before each use and have a monthly inspection record."}, {"area": "J. Material Handling and Storage", "prompt": "Hooks are not deformed or cracked and hoist chains including connections are visually inspected daily and have a monthly inspection documentation of record."}, {"area": "J. Material Handling and Storage", "prompt": "Safe clearance for materials handling equipment through aisle and doorways."}, {"area": "J. Material Handling and Storage", "prompt": "Aisles are permanently marked."}, {"area": "J. Material Handling and Storage", "prompt": "Pallets are inspected before being loaded or moved."}, {"area": "J. Material Handling and Storage", "prompt": "Pallet jacks and powered industrial trucks used for materials handling are maintained in safe operating condition."}, {"area": "J. Material Handling and Storage", "prompt": "Operators are instructed not to carry loads above people."}, {"area": "J. Material Handling and Storage", "prompt": "Pendant control switches are kept clean, and function label kept legible."}, {"area": "K. Powered Industrial Trucks", "prompt": "Workers are trained and certified by the employer to use the type(s) of PIT they operate. Only trained employees operate PITs."}, {"area": "K. Powered Industrial Trucks", "prompt": "Warning labels, tags, decals, plates, markings are updated, legible, and maintained."}, {"area": "K. Powered Industrial Trucks", "prompt": "Loads handled do not exceed the rated capacity of the PIT."}, {"area": "K. Powered Industrial Trucks", "prompt": "PITs in need of repair are removed from service immediately."}, {"area": "K. Powered Industrial Trucks", "prompt": "PITs have a warning horn, whistle, gong, or other device."}, {"area": "L. Personal Protective Equipment", "prompt": "Hazards that require PPE have been identified."}, {"area": "L. Personal Protective Equipment", "prompt": "Affected workers use the appropriate PPE."}, {"area": "L. Personal Protective Equipment", "prompt": "PPE is provided by the employer at no cost to the workers, except as noted in 29 CFR 1910.132(h)."}, {"area": "L. Personal Protective Equipment", "prompt": "Appropriate eye PPE is worn when workers are exposed to hazards such as dust, flying particles, metal, liquid chemicals, chemical gases or vapors and potentially injurious light radiation meeting ANSI standards."}, {"area": "L. Personal Protective Equipment", "prompt": "Protective gloves, aprons, shields, or other means are used where workers could be cut or where there is reasonably anticipated exposure to corrosive liquids, chemicals or blood."}, {"area": "L. Personal Protective Equipment", "prompt": "Appropriate foot protection is used where there is the risk for foot injuries from hot, corrosive, or poisonous substances, falling objects, crushing or penetrating actions."}, {"area": "L. Personal Protective Equipment", "prompt": "PPE is maintained in a sanitary condition and ready for use."}, {"area": "L. Personal Protective Equipment", "prompt": "Hazards that require the use of respiratory protection have been identified."}, {"area": "L. Personal Protective Equipment", "prompt": "Written Respiratory Protection Program has been established."}, {"area": "L. Personal Protective Equipment", "prompt": "Appropriate respirators are provided for workers use."}, {"area": "L. Personal Protective Equipment", "prompt": "As part of the written program, employees are trained on the correct usage and limitations of the respirators, and the respirators are NIOSH approved."}, {"area": "L. Personal Protective Equipment", "prompt": "Before first use or fit testing of a respirator, employees receive a medical evaluation."}]$items$::jsonb;
begin
  if exists (select 1 from public.assets where asset_type = 'Safety Self-Inspection') then return; end if;
  insert into public.assets (id, name, department, location, asset_type, criticality, osha, loto, cert_required, status, notes)
  values ('FUSE-SSI-WEL', 'Monthly OSHA Self-Inspection – Welding', 'Building Safety', 'Welding', 'Safety Self-Inspection', 'High', true, false, false, 'running',
          'Monthly safety self-inspection done by the Welding supervisor. Due by the 3rd Thursday of each month. Owned by Building Safety.');
  insert into public.asset_departments (asset_id, department) values ('FUSE-SSI-WEL', 'Welding');
  insert into public.checklists (asset_id, frequency, title, doc_id, revision, effective_date, approved_by, est_minutes, active, group_override, due_rule)
  values ('FUSE-SSI-WEL', 'monthly', 'Monthly OSHA Self-Inspection – Welding', 'CL-SSI-WEL-M', 1, shop_today(), 'Mike Lamarca', 45, true, 'supervisor', 'third_thursday')
  returning id into cid;
  insert into public.checklist_items (checklist_id, seq, area, prompt, input_type, pass_answer)
  select cid, e.ord::int, e.v->>'area', e.v->>'prompt', 'yesnona', 'yes' from jsonb_array_elements(items) with ordinality e(v, ord);
  insert into public.checklist_revisions (checklist_id, revision, title, items, change_note, approved_by, effective_date)
  select cid, 1, 'Monthly OSHA Self-Inspection – Welding',
         jsonb_agg(jsonb_build_object('seq', seq, 'area', area, 'prompt', prompt, 'criteria', criteria, 'input_type', input_type, 'pass_answer', pass_answer, 'manual_refs', manual_refs) order by seq),
         'First issue, from the Fuse Monthly OSHA Self-Inspection form', 'Mike Lamarca', shop_today()
    from public.checklist_items where checklist_id = cid;
  perform public.create_self_inspection('Machine Shop');
  perform public.create_self_inspection('Pre-Fab');
end $seed$;

-- 7. Monday emails: due notice (Monday 10 days before the due Thursday) and reminder (Monday of the due week).
--    The notify function decides whether today is one of those Mondays; this only wakes it up.
select cron.unschedule('email-self-inspection') where exists (select 1 from cron.job where jobname = 'email-self-inspection');
select cron.schedule('email-self-inspection', '*/15 * * * 1', $c$select public.notify_call('self_inspection')$c$);
