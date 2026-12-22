/**
 * Read a server-only env var. On Vercel the values are in process.env. Under
 * `astro dev`, .env is loaded into import.meta.env but not process.env.
 *
 * process.env comes first, and import.meta.env is indexed dynamically on
 * purpose: Vite inlines only static `import.meta.env.NAME` references at
 * build time, so this never bakes a secret into the server bundle.
 */
export function env(name: string): string {
  const fromProcess = typeof process !== 'undefined' ? process.env[name] : undefined;
  if (fromProcess) return fromProcess;
  const meta = import.meta.env as Record<string, string | undefined>;
  return meta[name] ?? '';
}
