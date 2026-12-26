-- Parts of a transcript already written, so a long sermon carries on where it
-- stopped after a speech-to-text usage limit or a restart (and is not paid for twice).
-- Shape: {"file": source_file_id, "total": 8, "parts": [[{start,end,text}, ...], ...]}
alter table sermons add column if not exists transcript_progress jsonb;
