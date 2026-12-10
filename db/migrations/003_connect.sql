-- One-click connections: after someone signs in to Facebook, the Pages they
-- can choose from are kept here (encrypted) for a few minutes until they pick.
create table connect_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  location_id  uuid references locations(id) on delete cascade,
  provider     text not null,
  data_enc     text not null,
  expires_at   timestamptz not null default now() + interval '30 minutes',
  created_at   timestamptz not null default now()
);
