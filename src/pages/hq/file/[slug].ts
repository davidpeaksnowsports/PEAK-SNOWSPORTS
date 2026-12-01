/**
 * Hand a signed-in member of staff a file from the private portal-files bucket.
 *
 * Mirrors /portal/file/[slug]: the page links here, never to storage, and this
 * redirects to a signed URL that dies in two minutes. Middleware has already
 * bounced anyone without an HQ profile; storage RLS (migration 0018) checks
 * again that the account is active staff.
 */
import type { APIRoute } from 'astro';
import { createHqClient, type HqUser } from '../../../lib/hq/supabase';
import { hqFileBySlug } from '../../../lib/hq/files';

export const prerender = false;

const SIGNED_URL_TTL_SECONDS = 120;

export const GET: APIRoute = async ({ params, locals, cookies, request }) => {
  const user = locals.hqUser as HqUser | null;
  if (!user) return new Response('Not found', { status: 404 });

  const file = params.slug ? hqFileBySlug(params.slug) : null;
  if (!file) return new Response('Not found', { status: 404 });

  const db = createHqClient(cookies, request);
  const { data: signed, error } = await db.storage
    .from('portal-files')
    .createSignedUrl(file.path, SIGNED_URL_TTL_SECONDS, { download: file.filename });

  if (error || !signed?.signedUrl) {
    console.error('[hq] signing failed for', file.path, error?.message);
    return new Response('That file could not be fetched. Tell David.', {
      status: 502,
      headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
    });
  }

  return new Response(null, {
    status: 302,
    headers: { Location: signed.signedUrl, 'Cache-Control': 'private, no-store' },
  });
};
