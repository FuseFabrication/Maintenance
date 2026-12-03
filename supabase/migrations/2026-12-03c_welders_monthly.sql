-- Welders: each welder's Daily and Weekly checks are combined into one Monthly check,
-- done by the floor (Welding), not Maintenance (group_override = 'floor').
-- Duplicate items between the daily and weekly lists are merged.
-- The old Daily and Weekly checklists are made inactive (not deleted), so every check
-- already done stays in the history and reports. Wire feeders are not changed.

create temp table w_assets (asset_id text primary key, model text not null);
insert into w_assets values
  ('FUSE-WLD-017', 'Lincoln CV-400-I Power Source'),
  ('FUSE-WLD-019', 'Lincoln CV-400-I Power Source'),
  ('FUSE-WLD-022', 'Lincoln CV-400-I Power Source'),
  ('FUSE-WLD-014', 'Red-D-Arc FX450 Power Source'),
  ('FUSE-WLD-018', 'Red-D-Arc FX450 Power Source'),
  ('FUSE-WLD-020', 'Red-D-Arc FX450 Power Source'),
  ('FUSE-WLD-021', 'Red-D-Arc FX450 Power Source'),
  ('FUSE-WLD-023', 'Red-D-Arc FX450 Power Source'),
  ('FUSE-WLD-007', 'Lincoln Precision TIG 275'),
  ('FUSE-WLD-012', 'Lincoln Precision TIG 275'),
  ('FUSE-WLD-005', 'Lincoln Square Wave TIG 255'),
  ('FUSE-WLD-006', 'Miller Synchrowave 250 DX TIG'),
  ('FUSE-WLD-009', 'Miller Synchrowave 250 DX TIG'),
  ('FUSE-WLD-004', 'Miller Millermatic 252 MIG'),
  ('FUSE-WLD-010', 'Miller Millermatic 252 MIG'),
  ('FUSE-WLD-011', 'Miller Millermatic 350P MIG'),
  ('FUSE-WLD-008', 'Miller Millermatic 355 MIG');

create temp table w_items (model text, seq int, area text, prompt text, crit text, refs jsonb);
insert into w_items values
  ('Lincoln CV-400-I Power Source', 10, 'Cables', 'Inspect the electrode and work cables and their connectors', 'No cuts, cracked insulation or bare spots; connectors tight. Damaged cable: tag out and tell maintenance', '[]'::jsonb),
  ('Lincoln CV-400-I Power Source', 20, 'Display', 'Power on: meter shows no error code (E##) and the thermal protection light is off', 'No error code; thermal light off. Error code or repeated thermal trips: tell maintenance', '[{"page": 19, "manual": "lincoln-cv400i"}]'::jsonb),
  ('Lincoln CV-400-I Power Source', 30, 'Case and fan', 'Case intact; fan runs; air inlets and outlets are clear of dust build-up', 'No missing panels; air moves freely; no visible dust clogging', '[{"page": 19, "manual": "lincoln-cv400i"}]'::jsonb),
  ('Lincoln CV-400-I Power Source', 40, 'Safety', 'Labels readable; no exposed wiring', 'All labels readable', '[]'::jsonb),
  ('Lincoln CV-400-I Power Source', 50, 'Terminals', 'Power OFF and locked out. Check output terminals, work clamp and cable lugs are clean and tight', 'No heat discoloration or loose lug', '[]'::jsonb),
  ('Lincoln CV-400-I Power Source', 60, 'Input', 'Check the input power cord and connection', 'No damage; connection tight', '[]'::jsonb),
  ('Red-D-Arc FX450 Power Source', 10, 'Cables', 'Inspect the electrode and work cables and their connectors', 'No cuts, cracked insulation or bare spots; connectors tight and not hot. Damaged cable: tag out and tell maintenance', '[]'::jsonb),
  ('Red-D-Arc FX450 Power Source', 20, 'Case and fan', 'Sheet metal case has no dents or breakage, all panels and external screws are in place; fan runs and the rear louvers are not blocked', 'Case sound; screws present (needed for strength and ground continuity); air moves freely', '[{"page": 23, "manual": "red-d-arc-fx450"}]'::jsonb),
  ('Red-D-Arc FX450 Power Source', 30, 'Thermal', 'Machine not tripping on thermal protection', 'No thermal shutdown during use. If it trips, let it cool and check duty cycle and airflow; repeated trips: tell maintenance', '[]'::jsonb),
  ('Red-D-Arc FX450 Power Source', 40, 'Safety', 'Labels readable; no exposed wiring', 'All labels readable; no exposed conductors', '[]'::jsonb),
  ('Red-D-Arc FX450 Power Source', 50, 'Terminals', 'Power OFF and locked out. Check output studs, work clamp and cable lugs are clean and tight', 'No heat discoloration or loose lug', '[]'::jsonb),
  ('Red-D-Arc FX450 Power Source', 60, 'Input', 'Check the input power cord and plug or connection', 'No damage; connection tight', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 10, 'Cables', 'Inspect the torch cable, work cable and control cable for fraying, cuts and bare spots', 'No damage; rubber coverings free of cuts and cracks. Damaged cables leak high frequency - tag out and tell maintenance', '[{"page": 31, "manual": "lincoln-precision-tig-275"}]'::jsonb),
  ('Lincoln Precision TIG 275', 20, 'Torch', 'Torch, collet, nozzle and tungsten in good condition; torch and gas fittings tight with no leaks', 'No cracks or damage; tungsten sharp and clean; no gas leaks at the torch, hose or regulator', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 30, 'Ventilation', 'Cooling air louvers and vents are clear and the area around the welder is clean', 'Air can move freely in and out; no dust build-up or blocked louvers', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 40, 'Gas', 'Shielding gas cylinder is upright and chained; regulator and hose connections tight', 'Secured upright; no gas leaks; flow set for the job', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 50, 'Power-up', 'Switch the welder on. Watch the yellow Thermal Shutdown light and listen to the cooling fan', 'Fan runs briefly at power-up; Thermal Shutdown light is OFF. If the light stays on, tag out and tell maintenance', '[{"page": 31, "manual": "lincoln-precision-tig-275"}]'::jsonb),
  ('Lincoln Precision TIG 275', 60, 'Controls', 'Foot pedal or hand Amptrol, arc start switch and their cord work and are not damaged', 'Output follows the control; cord and plug undamaged', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 70, 'Work clamp', 'Work clamp and cable lugs are clean and tight; clamp makes solid contact', 'No heat discoloration, loose lug or corrosion', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 80, 'Case', 'Case panels and access covers are in place and secure; no dents or damage', 'All panels fitted; no loose parts', '[]'::jsonb),
  ('Lincoln Precision TIG 275', 90, 'Input', 'Input cord, plug and strain relief undamaged', 'No cuts, burns or loose strain relief', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 10, 'Cables', 'Inspect the torch cable, work cable and control cable for fraying, cuts and bare spots', 'No damage; rubber coverings free of cuts and cracks. Damaged cables leak high frequency - tag out and tell maintenance', '[{"page": 25, "manual": "lincoln-sw-tig-255"}]'::jsonb),
  ('Lincoln Square Wave TIG 255', 20, 'Torch', 'Torch, collet, nozzle and tungsten in good condition; torch and gas fittings tight with no leaks', 'No cracks or damage; tungsten sharp and clean; no gas leaks at the torch, hose or regulator', '[{"page": 25, "manual": "lincoln-sw-tig-255"}]'::jsonb),
  ('Lincoln Square Wave TIG 255', 30, 'Ventilation', 'Air louvers at the rear and sides are clear and the area around the welder is clean', 'Air can move freely in and out; no dust build-up or blocked louvers', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 40, 'Gas', 'Shielding gas cylinder is upright and chained; regulator and hose connections tight', 'Secured upright; no gas leaks; flow set for the job', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 50, 'Power-up', 'Switch the welder on and check the meters and the yellow Thermal Protection light', 'Meters light up; Thermal Protection light is OFF. If it stays on, tag out and tell maintenance', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 60, 'Controls', 'Foot pedal or hand Amptrol, arc start switch and their cord work and are not damaged', 'Output follows the control; cord and plug undamaged', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 70, 'Work clamp', 'Work clamp and cable lugs are clean and tight; clamp makes solid contact', 'No heat discoloration, loose lug or corrosion', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 80, 'Case', 'Case panels and access covers are in place and secure; no dents or damage', 'All panels fitted; no loose parts', '[]'::jsonb),
  ('Lincoln Square Wave TIG 255', 90, 'Input', 'Input cord, plug and strain relief undamaged', 'No cuts, burns or loose strain relief', '[]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 10, 'Cables', 'Inspect the torch cable, work cable and control cable', 'No cuts, cracked insulation or bare spots. Damaged cable leaks high frequency - tag out and tell maintenance', '[{"page": 52, "manual": "miller-syncrowave-250dx"}]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 20, 'Torch', 'Torch, collet, nozzle and tungsten in good condition; torch and gas fittings tight with no leaks', 'No cracks or damage; tungsten sharp and clean; no gas leaks at the torch, hose or regulator', '[{"page": 52, "manual": "miller-syncrowave-250dx"}]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 30, 'Ventilation', 'Air vents are clear and the area around the welder is clean', 'Air can move freely; no dust build-up or blocked vents', '[]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 40, 'Gas', 'Shielding gas cylinder upright and chained; regulator and hose connections tight', 'Secured upright; no leaks', '[{"page": 52, "manual": "miller-syncrowave-250dx"}]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 50, 'Controls', 'Foot pedal or hand control and their cord work and are undamaged', 'Output follows the control; cord and plug undamaged', '[]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 60, 'Work clamp', 'Work clamp and cable lugs are clean and tight', 'No heat discoloration or loose lug', '[{"page": 52, "manual": "miller-syncrowave-250dx"}]'::jsonb),
  ('Miller Synchrowave 250 DX TIG', 70, 'Case', 'Case panels in place and secure; labels readable', 'No loose parts or missing panels', '[{"page": 52, "manual": "miller-syncrowave-250dx"}]'::jsonb),
  ('Miller Millermatic 252 MIG', 10, 'Cables', 'Inspect the weld cable, gun cable and shielding gas hose and fittings', 'No cuts, cracked insulation or bare spots; no gas leaks. Damaged cable: tag out and tell maintenance', '[{"page": 35, "manual": "miller-millermatic-252"}]'::jsonb),
  ('Miller Millermatic 252 MIG', 20, 'Gun', 'Gun, liner, contact tip and nozzle in good condition and the right size for the wire', 'No damage or heavy spatter; tip not worn oval; nozzle clear', '[]'::jsonb),
  ('Miller Millermatic 252 MIG', 30, 'Drive rolls', 'With the power off, clean the drive roll grooves and wire inlet guide. Then check the groove matches the wire size and the wire feeds smoothly (cold feed)', 'Grooves clean, no wire shavings; wire feeds without slipping or birdnesting; pressure arm closed; replace worn rolls', '[{"page": 35, "manual": "miller-millermatic-252"}]'::jsonb),
  ('Miller Millermatic 252 MIG', 40, 'Wire and gas', 'Wire spool seated and not rusty; shielding gas cylinder upright and chained, regulator and hose tight', 'No rust or kinks; no gas leaks', '[]'::jsonb),
  ('Miller Millermatic 252 MIG', 50, 'Safety', 'Doors and covers closed; no damaged case or exposed wiring; labels readable', 'All panels in place', '[{"page": 35, "manual": "miller-millermatic-252"}]'::jsonb),
  ('Miller Millermatic 252 MIG', 60, 'Terminals', 'Check the weld terminals, work clamp and cable lugs are clean and tight', 'No heat discoloration or loose lug', '[{"page": 35, "manual": "miller-millermatic-252"}]'::jsonb),
  ('Miller Millermatic 350P MIG', 10, 'Cables', 'Inspect the weld cable, gun cable and shielding gas hose and fittings', 'No cuts, cracked insulation or bare spots; no gas leaks. Damaged cable: tag out and tell maintenance', '[{"page": 45, "manual": "miller-millermatic-350p"}]'::jsonb),
  ('Miller Millermatic 350P MIG', 20, 'Gun', 'Gun, liner, contact tip and nozzle in good condition and the right size for the wire', 'No damage or heavy spatter; tip not worn oval; nozzle clear', '[]'::jsonb),
  ('Miller Millermatic 350P MIG', 30, 'Drive rolls', 'With the power off, clean the drive roll grooves and wire inlet guide. Then check the groove matches the wire size and the wire feeds smoothly (cold feed)', 'Grooves clean, no wire shavings; wire feeds without slipping or birdnesting; pressure arm closed; replace worn rolls', '[{"page": 45, "manual": "miller-millermatic-350p"}]'::jsonb),
  ('Miller Millermatic 350P MIG', 40, 'Wire and gas', 'Wire spool seated and not rusty; shielding gas cylinder upright and chained, regulator and hose tight', 'No rust or kinks; no gas leaks', '[]'::jsonb),
  ('Miller Millermatic 350P MIG', 50, 'Safety', 'Doors and covers closed; no damaged case or exposed wiring; labels readable', 'All panels in place', '[{"page": 45, "manual": "miller-millermatic-350p"}]'::jsonb),
  ('Miller Millermatic 350P MIG', 60, 'Terminals', 'Check the weld terminals, work clamp and cable lugs are clean and tight', 'No heat discoloration or loose lug', '[{"page": 45, "manual": "miller-millermatic-350p"}]'::jsonb),
  ('Miller Millermatic 355 MIG', 10, 'Cables', 'Inspect the weld cable, gun cable and shielding gas hose and fittings', 'No cuts, cracked insulation or bare spots; no gas leaks. Damaged cable: tag out and tell maintenance', '[{"page": 57, "manual": "miller-millermatic-355"}]'::jsonb),
  ('Miller Millermatic 355 MIG', 20, 'Gun', 'Gun, liner, contact tip and nozzle in good condition and the right size for the wire', 'No damage or heavy spatter; tip not worn oval; nozzle clear', '[]'::jsonb),
  ('Miller Millermatic 355 MIG', 30, 'Drive rolls', 'With the power off, clean the drive roll grooves and wire inlet guide. Then check the groove matches the wire size and the wire feeds smoothly (cold feed)', 'Grooves clean, no wire shavings; wire feeds without slipping or birdnesting; pressure arm closed; replace worn rolls', '[{"page": 57, "manual": "miller-millermatic-355"}]'::jsonb),
  ('Miller Millermatic 355 MIG', 40, 'Wire and gas', 'Wire spool seated and not rusty; shielding gas cylinder upright and chained, regulator and hose tight', 'No rust or kinks; no gas leaks', '[]'::jsonb),
  ('Miller Millermatic 355 MIG', 50, 'Safety', 'Doors and covers closed; no damaged case or exposed wiring; labels readable', 'All panels in place', '[{"page": 57, "manual": "miller-millermatic-355"}]'::jsonb),
  ('Miller Millermatic 355 MIG', 60, 'Terminals', 'Check the weld terminals, work clamp and cable lugs are clean and tight', 'No heat discoloration or loose lug', '[{"page": 57, "manual": "miller-millermatic-355"}]'::jsonb);

insert into public.checklists (asset_id, frequency, title, doc_id, revision, effective_date, approved_by, est_minutes, active, group_override)
select a.asset_id, 'monthly', a.model || ' - Monthly Check', 'CL-WLD-' || split_part(a.asset_id, '-', 3) || '-M',
       1, date '2026-12-03', 'Mike Lamarca', 10, true, 'floor'
from w_assets a;

insert into public.checklist_items (checklist_id, seq, area, prompt, criteria, input_type, pass_answer, manual_refs)
select c.id, i.seq, i.area, i.prompt, i.crit, 'yesno', 'yes', i.refs
from w_assets a
join public.checklists c on c.asset_id = a.asset_id and c.active and c.frequency = 'monthly' and c.doc_id = 'CL-WLD-' || split_part(a.asset_id, '-', 3) || '-M'
join w_items i on i.model = a.model;

-- Rev 1 record for each new checklist (ISO 9001 revision history).
insert into public.checklist_revisions (checklist_id, revision, title, items, change_note, approved_by, effective_date)
select c.id, 1, c.title,
       (select jsonb_agg(jsonb_build_object('seq', i.seq, 'area', i.area, 'prompt', i.prompt, 'criteria', i.criteria,
                'input_type', i.input_type, 'manual_refs', i.manual_refs, 'pass_answer', i.pass_answer) order by i.seq)
          from public.checklist_items i where i.checklist_id = c.id),
       'Daily and weekly checks combined into one monthly check done by the floor (duplicates merged)', 'Mike Lamarca', date '2026-12-03'
from w_assets a
join public.checklists c on c.asset_id = a.asset_id and c.active and c.frequency = 'monthly' and c.doc_id = 'CL-WLD-' || split_part(a.asset_id, '-', 3) || '-M';

update public.checklists set active = false
where asset_id in (select asset_id from w_assets) and frequency in ('daily', 'weekly') and active;

-- Expect 17 welders, each with one active Monthly (floor) and no active Daily or Weekly.
do $$ begin
  if (select count(*) from public.checklists c join w_assets a using (asset_id) where c.active and c.frequency = 'monthly' and c.assigned_group = 'floor') <> 17
     or exists (select 1 from public.checklists c join w_assets a using (asset_id) where c.active and c.frequency in ('daily', 'weekly'))
     or (select count(*) from public.checklist_items i join public.checklists c on c.id = i.checklist_id join w_assets a using (asset_id) where c.active and c.frequency = 'monthly')
        <> (select count(*) from w_assets a join w_items i on i.model = a.model)
  then raise exception 'Welder checklist change did not come out as expected'; end if;
end $$;

drop table w_items;
drop table w_assets;
