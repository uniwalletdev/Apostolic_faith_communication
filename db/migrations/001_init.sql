-- AFM Connect: initial schema.
-- Plain PostgreSQL (13+). No extensions required, so it runs unchanged on
-- Azure Database for PostgreSQL (Flexible Server), a local server or Docker.

-- Locations: HQ, churches, UK groups and European groups -------------------
create table locations (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,               -- short code used in WhatsApp, e.g. BEXLEY
  name          text not null,
  kind          text not null check (kind in ('hq', 'church', 'group', 'european_group')),
  parent_id     uuid references locations(id),
  address       text,
  email         text,
  phone         text,
  country       text not null default 'United Kingdom',
  meeting_note  text,                                -- e.g. "Sundays 10:30am"
  timezone      text not null default 'Europe/London',
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

-- Staff who sign in to the back office -----------------------------------
create table users (
  id                 uuid primary key default gen_random_uuid(),
  email              text not null,
  name               text,
  is_national_admin  boolean not null default false,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  last_login_at      timestamptz
);
create unique index users_email_key on users (lower(email));

create table role_assignments (
  user_id      uuid not null references users(id) on delete cascade,
  location_id  uuid not null references locations(id) on delete cascade,
  role         text not null check (role in ('location_admin', 'pastor', 'media')),
  primary key (user_id, location_id, role)
);

-- Audience lists that members join and messages target ---------------------
create table audience_lists (
  key          text primary key,                   -- e.g. everyone, youth, workers
  name         text not null,
  description  text
);

-- Which features each location has switched on ----------------------------
create table location_modules (
  location_id  uuid not null references locations(id) on delete cascade,
  module_key   text not null,
  enabled      boolean not null default false,
  primary key (location_id, module_key)
);

-- Stored images (memory verse cards, post images) --------------------------
create table media (
  id            uuid primary key default gen_random_uuid(),
  filename      text not null,
  content_type  text not null,
  bytes         bytea not null,
  width         int,
  height        int,
  created_at    timestamptz not null default now()
);

-- Schedule: one-off or repeating events ------------------------------------
create table events (
  id                uuid primary key default gen_random_uuid(),
  location_id       uuid references locations(id) on delete cascade, -- null = national (all locations)
  title             text not null,
  description       text,
  venue             text,
  join_url          text,
  starts_at         timestamptz not null,           -- first occurrence
  duration_minutes  int not null default 60,
  repeat_rule       text,                            -- iCalendar RRULE, null = does not repeat
  timezone          text not null default 'Europe/London',
  audience_lists    text[] not null default '{everyone}',
  channels          text[] not null default '{}',
  reminder_offsets  int[] not null default '{}',     -- minutes before each occurrence
  status            text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  created_by        uuid references users(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index events_location_idx on events (location_id);

-- Posts: anything that goes out on one or more channels --------------------
create table posts (
  id                  uuid primary key default gen_random_uuid(),
  location_id         uuid references locations(id) on delete cascade, -- null = national
  title               text not null,
  body                text not null default '',
  link_url            text,
  image_id            uuid references media(id),
  channels            text[] not null default '{}',
  audience_lists      text[] not null default '{everyone}',
  status              text not null default 'draft' check (status in
                        ('draft', 'pending_approval', 'scheduled', 'publishing', 'published', 'partly_failed', 'failed', 'cancelled')),
  publish_at          timestamptz,
  expires_at          timestamptz,                   -- e.g. take website post down after the event
  source              text not null default 'manual' check (source in ('manual', 'event_reminder', 'memory_verse', 'live_alert')),
  source_ref          text,
  whatsapp_buttons    jsonb,                         -- [{id, title}] quick-reply buttons
  created_by          uuid references users(id),
  approved_by         uuid references users(id),
  approved_at         timestamptz,
  website_removed_at  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index posts_due_idx on posts (status, publish_at);

create table deliveries (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references posts(id) on delete cascade,
  channel       text not null,
  status        text not null default 'queued' check (status in ('queued', 'sent', 'manual', 'skipped', 'failed')),
  detail        text,
  external_id   text,
  external_url  text,
  recipients    int,
  attempts      int not null default 0,
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (post_id, channel)
);

-- Event reminders already generated (so each is sent once) -----------------
create table reminder_runs (
  event_id        uuid not null references events(id) on delete cascade,
  occurrence_at   timestamptz not null,
  offset_minutes  int not null,
  post_id         uuid references posts(id) on delete set null,
  created_at      timestamptz not null default now(),
  primary key (event_id, occurrence_at, offset_minutes)
);

-- Weekly memory verses ---------------------------------------------------
create table memory_verses (
  id            uuid primary key default gen_random_uuid(),
  week_of       date not null,
  series        text not null default 'Bible Study',
  reference     text not null,
  verse_text    text not null,
  lesson_title  text,
  source_url    text,
  status        text not null default 'suggested' check (status in ('suggested', 'approved', 'posted', 'rejected')),
  image_id      uuid references media(id),
  post_id       uuid references posts(id) on delete set null,
  approved_by   uuid references users(id),
  created_at    timestamptz not null default now(),
  unique (week_of, series)
);

-- Members who opted in on WhatsApp (special-category data: faith) ----------
create table members (
  id               uuid primary key default gen_random_uuid(),
  location_id      uuid references locations(id) on delete set null,
  name             text,
  phone_e164       text not null unique,            -- digits only, with country code, e.g. 447700900123
  email            text,
  lists            text[] not null default '{everyone}',
  consent_at       timestamptz,
  consent_source   text check (consent_source in ('whatsapp_join', 'web_form', 'admin')),
  opted_out_at     timestamptz,
  last_inbound_at  timestamptz,                     -- opens WhatsApp's free 24-hour window
  created_at       timestamptz not null default now()
);
create index members_location_idx on members (location_id);

create table prayer_requests (
  id           uuid primary key default gen_random_uuid(),
  member_id    uuid references members(id) on delete set null,
  location_id  uuid references locations(id) on delete set null,
  request      text not null,
  status       text not null default 'new' check (status in ('new', 'prayed', 'closed')),
  created_at   timestamptz not null default now()
);

create table inbound_messages (
  id             uuid primary key default gen_random_uuid(),
  wa_message_id  text unique,
  from_phone     text not null,
  kind           text not null,
  body           text,
  received_at    timestamptz not null default now()
);

-- Channel connections (secrets are stored encrypted) -----------------------
create table connections (
  id               uuid primary key default gen_random_uuid(),
  location_id      uuid references locations(id) on delete cascade, -- null = national/shared account
  channel          text not null,
  label            text,
  config           jsonb not null default '{}',     -- non-secret settings (page id, site URL…)
  secret_enc       text,                            -- AES-256-GCM encrypted JSON (tokens, passwords)
  status           text not null default 'not_connected' check (status in ('connected', 'error', 'not_connected')),
  last_checked_at  timestamptz,
  last_error       text,
  created_at       timestamptz not null default now()
);
create unique index connections_scope_key
  on connections (coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), channel);

create table settings (
  key    text primary key,
  value  jsonb not null
);

create table audit_log (
  id          bigserial primary key,
  user_id     uuid references users(id) on delete set null,
  action      text not null,
  entity      text,
  entity_id   text,
  detail      jsonb,
  created_at  timestamptz not null default now()
);
