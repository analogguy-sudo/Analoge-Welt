-- Filme, die im Labor entwickelt werden
-- Einmal im Supabase SQL Editor ausführen. Bestehende Daten bleiben unverändert, es wird keine Tabelle angelegt.
-- dev_by:   'selbst' oder 'labor' (leer = noch offen)
-- lab_name: Name des Labors, z. B. „Fotoimpex“
-- „Zurück vom Labor am“ steht wie bei selbst entwickelten Filmen in developed_on.

alter table public.rolls
  add column if not exists dev_by text check (dev_by in ('selbst', 'labor')),
  add column if not exists lab_name text check (char_length(lab_name) <= 120);
