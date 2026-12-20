import fs from 'node:fs';
import path from 'node:path';

export const LINK_FILE = '.bitqate.json';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LinkedRef {
  id: string;
  name: string;
}

export interface DirLink {
  file: string;
  server?: LinkedRef;
  project?: LinkedRef;
  services: Record<string, LinkedRef>;
}

function ref(v: any): LinkedRef | undefined {
  if (!v || typeof v.id !== 'string' || !UUID.test(v.id)) return undefined;
  return { id: v.id, name: typeof v.name === 'string' ? v.name : v.id };
}

export function readLinkFile(file: string): DirLink | null {
  let raw: any;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const services: Record<string, LinkedRef> = {};
  if (raw.services && typeof raw.services === 'object')
    for (const [k, v] of Object.entries(raw.services)) {
      const r = ref(v);
      if (r) services[k] = r;
    }
  const server = ref(raw.server);
  if (!server && !Object.keys(services).length) return null;
  return { file, server, project: ref(raw.project), services };
}

export function findLink(start: string = process.cwd()): DirLink | null {
  let dir = path.resolve(start);
  for (;;) {
    const file = path.join(dir, LINK_FILE);
    if (fs.existsSync(file)) return readLinkFile(file);
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function linkedServers(link: DirLink | null): LinkedRef[] {
  if (!link) return [];
  if (link.server) return [link.server];
  return Object.values(link.services);
}

export function writeServerLink(dir: string, server: LinkedRef): string {
  const file = path.join(dir, LINK_FILE);
  fs.writeFileSync(
    file,
    `${JSON.stringify({ server: { id: server.id, name: server.name } }, null, 2)}\n`,
  );
  return file;
}
