-- Sermon clips: upload a Sunday sermon, get short vertical clips with captions,
-- approve them, and post them everywhere with a link back to the full sermon.

-- Large files (videos) live in file storage (a disk volume or S3-compatible
-- bucket); this table only records where they are.
create table files (
  id            uuid primary key default gen_random_uuid(),
  storage_key   text not null unique,
  filename      text not null,
  content_type  text not null,
  size_bytes    bigint,
  status        text not null default 'pending' check (status in ('pending', 'ready')),
  created_by    uuid references users(id),
  created_at    timestamptz not null default now()
);

create table sermons (
  id                uuid primary key default gen_random_uuid(),
  location_id       uuid references locations(id) on delete set null,   -- null = national
  title             text not null,
  preacher          text,
  preached_on       date,
  full_sermon_url   text,                         -- e.g. the YouTube video of the whole service
  source_file_id    uuid references files(id) on delete set null,
  source_url        text,                         -- or a direct download link we fetch
  duration_seconds  numeric,
  transcript        jsonb,                        -- [{start, end, text}] in seconds
  transcript_source text check (transcript_source in ('captions', 'ai', 'none')),
  status            text not null default 'queued' check (status in
                      ('queued', 'fetching', 'transcribing', 'needs_transcript', 'suggesting', 'ready', 'failed')),
  error             text,
  created_by        uuid references users(id),
  created_at        timestamptz not null default now()
);

create table sermon_clips (
  id             uuid primary key default gen_random_uuid(),
  sermon_id      uuid not null references sermons(id) on delete cascade,
  start_seconds  numeric not null,
  end_seconds    numeric not null,
  hook           text not null,                   -- short title shown on the clip
  caption        text not null default '',        -- social media caption
  reason         text,                            -- why this moment was suggested
  score          int,
  style          text not null default 'blur' check (style in ('blur', 'crop')),
  suggested_by   text not null default 'manual' check (suggested_by in ('ai', 'keywords', 'manual')),
  status         text not null default 'suggested' check (status in
                   ('suggested', 'rendering', 'rendered', 'approved', 'posted', 'rejected', 'failed')),
  video_file_id  uuid references files(id) on delete set null,
  thumb_id       uuid references media(id) on delete set null,
  post_id        uuid references posts(id) on delete set null,
  error          text,
  created_at     timestamptz not null default now(),
  check (end_seconds > start_seconds)
);
create index sermon_clips_sermon_idx on sermon_clips (sermon_id);

-- Background work (downloading, transcribing, cutting video) --------------------
create table jobs (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('fetch_source', 'transcribe', 'suggest', 'render_clip')),
  ref_id      uuid not null,
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts    int not null default 0,
  last_error  text,
  run_after   timestamptz not null default now(),
  locked_at   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index jobs_queue_idx on jobs (status, run_after);

-- Posts can carry a video.
alter table posts add column video_file_id uuid references files(id) on delete set null;
alter table posts drop constraint posts_source_check;
alter table posts add constraint posts_source_check check (source in ('manual', 'event_reminder', 'memory_verse', 'live_alert', 'sermon_clip'));

insert into settings (key, value) values
  ('sermon_clips', '{"channels": ["whatsapp", "facebook", "instagram", "youtube", "tiktok", "telegram"], "post_time": "12:00", "clips_per_sermon": 4, "min_seconds": 30, "max_seconds": 60, "style": "blur"}')
on conflict (key) do nothing;
