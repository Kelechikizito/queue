// GET ?label=carol → whether carol.queue.eth is free, or who holds it and what it lists. Read-only.

import { checkName, isLabel } from '@/lib/names';

export async function GET(req: Request) {
  const label = (new URL(req.url).searchParams.get('label') ?? '').trim().toLowerCase();
  if (!isLabel(label)) {
    return Response.json({ error: 'Use lowercase letters, digits and hyphens (not at the start or end), up to 63.' }, { status: 400 });
  }
  try {
    return Response.json(await checkName(label));
  } catch (e) {
    return Response.json({ error: `Couldn't read ENS: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
