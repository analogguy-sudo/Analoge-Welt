-- Entwickeln: Logbuch-Erweiterung, eigene Rezepte, Chemie-Vorrat und Verbrauch
-- Einmal im Supabase SQL Editor ausführen. Bestehende Daten bleiben unverändert.
-- Zählweise: 1 Film = 1 Kleinbild-, Rollfilm oder Planfilm 20×25 (wie in den Datenblättern);
-- Papier in Blatt (m² rechnet die App beim Anlegen um).

-- 1) Logbuch: rolls um Randcode und Zahl der Spulen erweitern
alter table public.rolls
  add column if not exists rebate_code text,
  add column if not exists reels smallint check (reels between 1 and 20);

-- 2) Eigene Rezepte (steps = gleiches Format wie der JSON-Export)
--    Beispiel steps:
--    [{"name":"Vorwässern","sec":60},
--     {"name":"Entwickler","sec":780,"agitation":{"erst":30,"alle":60,"dauer":10}},
--     {"name":"Stoppbad","sec":60},
--     {"name":"Fixierer","sec":300,"agitation":{"erst":30,"alle":60,"dauer":10}},
--     {"name":"Wässern","sec":600}]
create table if not exists public.dev_presets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  film        text,
  developer   text,
  dilution    text,
  ei          int check (ei > 0),
  temp_c      numeric(3,1) check (temp_c between 10 and 45),
  steps       jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 3) Chemie-Ansätze, getrennt nach Film und Papier
create table if not exists public.dev_chemie (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  art           text not null check (art in ('entwickler','stopp','fixierer','netzmittel','sonstige')),
  fuer          text not null check (fuer in ('film','papier')),
  dilution      text,
  volumen_ml    int check (volumen_ml > 0),
  kapazitaet    numeric check (kapazitaet > 0),
  einheit       text not null default 'filme' check (einheit in ('filme','blatt')),
  einmal        boolean not null default false,
  angesetzt_am  date,
  haltbar_bis   date,
  aufgebraucht  boolean not null default false,
  notes         text,
  created_at    timestamptz not null default now()
);

-- 4) Verbrauch je Durchgang (Rest = kapazitaet minus Summe menge; rechnet die App)
create table if not exists public.dev_verbrauch (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  chemie_id  uuid not null references public.dev_chemie on delete cascade,
  roll_id    uuid references public.rolls on delete set null,
  menge      numeric not null check (menge > 0),
  datum      date not null default current_date
);

-- Indizes
create index if not exists dev_presets_user_idx     on public.dev_presets   (user_id);
create index if not exists dev_chemie_user_idx      on public.dev_chemie    (user_id);
create index if not exists dev_verbrauch_user_idx   on public.dev_verbrauch (user_id);
create index if not exists dev_verbrauch_chemie_idx on public.dev_verbrauch (chemie_id);
create index if not exists dev_verbrauch_roll_idx   on public.dev_verbrauch (roll_id);

-- Zugriff: jede Person sieht und ändert nur ihre eigenen Zeilen
alter table public.dev_presets   enable row level security;
alter table public.dev_chemie    enable row level security;
alter table public.dev_verbrauch enable row level security;

drop policy if exists "Presets: eigene" on public.dev_presets;
create policy "Presets: eigene" on public.dev_presets for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "Chemie: eigene" on public.dev_chemie;
create policy "Chemie: eigene" on public.dev_chemie for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "Verbrauch: eigene" on public.dev_verbrauch;
create policy "Verbrauch: eigene" on public.dev_verbrauch for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
