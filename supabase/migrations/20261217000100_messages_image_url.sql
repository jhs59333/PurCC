-- Add image_url column for normal inline photo messages in cloud chats
alter table public.messages
  add column if not exists image_url text;
