-- 4 December 2026 - Aaria paid face looks (master plan A4). DATA-AFFECTING: adds one row to feature_flags.
--
-- The app has checked the switch 'aaria_face_all_looks' since 20 Nov, but the
-- row was never added, and a missing row means "open to everyone". So the
-- extra realistic looks were free for all, and could never lock again after a
-- downgrade. The founder's split (master plan A4, 25 Nov): free = no face, the
-- simple face, both anime faces, realistic Look 1 of the woman and the man,
-- and the woman in a saree / man in a kurta. The other realistic looks need
-- Plus or above. (Which looks are free is decided in src/lib/avatar/face-pref.js;
-- this row only says which plans open the rest.)
--
-- feature_flags.feature_name is unique (checked live, 4 Dec), and
-- enabled_for_tiers is text[].
insert into public.feature_flags (feature_name, enabled_for_tiers, description)
values ('aaria_face_all_looks', array['plus','family','business','growth','pro','enterprise'],
        'Extra realistic Aaria face looks (Plus and above)')
on conflict (feature_name) do update set enabled_for_tiers = excluded.enabled_for_tiers,
                                         description = excluded.description;

-- Undo: delete from public.feature_flags where feature_name = 'aaria_face_all_looks';
