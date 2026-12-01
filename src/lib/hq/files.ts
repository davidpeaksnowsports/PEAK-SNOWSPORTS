/**
 * Files office staff can download from Peak HQ.
 *
 * The same pattern as the instructor hub (src/lib/portal/files.ts): files sit
 * in the private `portal-files` bucket under `hq/`, readable by active staff
 * (migration 0018), and the page links to /hq/file/<slug>, which signs a
 * two-minute URL. This list maps slugs to paths; it is not access control.
 *
 * To add one: upload it under `hq/` and add a line here.
 *
 *   node --env-file=.env scripts/portal/upload-file.mjs <local-file> hq/<name>
 */
export interface HqFile {
  slug: string;
  title: string;
  /** Path inside the private `portal-files` bucket. Must start with `hq/`. */
  path: string;
  /** What the browser should call it when it lands in Downloads. */
  filename: string;
}

export const HQ_FILES: HqFile[] = [
  {
    slug: 'invoice-template',
    title: 'Invoice template',
    path: 'hq/Peak-booking-invoice-template.docx',
    filename: 'Peak-booking-invoice-template.docx',
  },
];

export const hqFileBySlug = (slug: string) => HQ_FILES.find((f) => f.slug === slug) ?? null;
