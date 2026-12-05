-- Reiter „Tabellen“: zweite Zeile in der Tabelle „handbuch“ erlauben
-- Im Supabase-Projekt „Apps“ im SQL-Editor einmal ausführen.
-- id = 1: Buchtext (Reiter „Handbuch“), id = 2: Tabellen zum Nachschlagen (Reiter „Tabellen“).
-- Die Zugriffsregel „Handbuch: nur Admin“ gilt für alle Zeilen und bleibt unverändert.

alter table public.handbuch drop constraint if exists handbuch_id_check;
alter table public.handbuch add constraint handbuch_id_check check (id in (1, 2));
