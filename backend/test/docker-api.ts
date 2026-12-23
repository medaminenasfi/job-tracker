import type { DockerEngine } from '../src/latex/docker-engine';

// Typed access to the Docker Engine API for the real-sandbox hardening suites,
// which inspect the containers the compiler actually starts.

type Send = (
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body: unknown,
  timeoutMs: number,
  asJson?: boolean,
) => Promise<{ status: number; json: unknown }>;

type ContainerSummary = { Id: string; Names?: string[] };

export type ContainerInfo = {
  Config: { User: string };
  HostConfig: {
    NetworkMode: string;
    ReadonlyRootfs: boolean;
    CapDrop: string[];
    PidsLimit: number;
    Memory: number;
    NanoCpus: number;
    SecurityOpt: string[];
    Tmpfs?: Record<string, string>;
  };
};

// DockerEngine.send is private by design; only these tests reach into it.
function send(engine: DockerEngine): Send {
  const target = engine as unknown as { send: Send };
  return target.send.bind(engine);
}

export async function listJobContainers(
  engine: DockerEngine,
): Promise<ContainerSummary[]> {
  const res = await send(engine)(
    'GET',
    '/containers/json?all=true',
    undefined,
    5000,
    true,
  );
  if (!Array.isArray(res.json)) return [];
  return (res.json as ContainerSummary[]).filter((c) =>
    c.Names?.some((name) => name.includes('jobtracker-latex')),
  );
}

export async function inspectContainer(
  engine: DockerEngine,
  id: string,
): Promise<ContainerInfo> {
  const res = await send(engine)(
    'GET',
    `/containers/${id}/json`,
    undefined,
    5000,
    true,
  );
  return res.json as ContainerInfo;
}

export async function killContainer(
  engine: DockerEngine,
  id: string,
): Promise<void> {
  await send(engine)('POST', `/containers/${id}/kill`, undefined, 5000);
}
