// Minimal stubs so `tsc` can type-check our own code without Deno installed.
// They are intentionally loose (`any`) for the Supabase client, so this catches syntax and logic-type
// mistakes in OUR code, not mismatches against the real supabase-js types. Run `deno check` for that.
declare namespace Deno {
  const env: { get(key: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>): unknown;
}
declare module "npm:@supabase/supabase-js@2" {
  // deno-lint-ignore no-explicit-any
  export function createClient(url: string, key: string, options?: any): any;
}
