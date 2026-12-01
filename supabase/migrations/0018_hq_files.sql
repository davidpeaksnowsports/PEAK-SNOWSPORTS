-- Downloadable files for Peak HQ: the booking specialists' invoice template,
-- and whatever else office staff need to take away and fill in.
--
-- Same private bucket as the instructor hub (0011), under an `hq/` folder.
-- Staff can read that folder only; the instructors' policy already reads the
-- whole bucket, which is fine because nothing in it is secret.
--
-- The site links to /hq/file/<slug>, which checks the session and mints a
-- short-lived signed URL. Writes stay service-role only.

create policy "staff read hq files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'portal-files'
    and (storage.foldername(name))[1] = 'hq'
    and public.staff_is_active()
  );
