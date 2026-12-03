import { createSocket } from "node:dgram";

const MULTICAST_ADDRESS = "224.0.0.251";
const MULTICAST_PORT = 5353;
const SERVICE_NAME = "_yandexio._tcp.local";
const DNS_TYPE_PTR = 12;
const DNS_TYPE_TXT = 16;
const DNS_TYPE_SRV = 33;
const DNS_TYPE_A = 1;
const DNS_CLASS_IN = 1;
const DEFAULT_TIMEOUT_MS = 2_500;

export interface DiscoveredStation {
  deviceId: string;
  platform: string;
  host: string;
  port: number;
}

interface DnsRecord {
  name: string;
  type: number;
  data: Buffer;
  offset: number;
  length: number;
}

export function parseMdnsPacket(buf: Buffer): DiscoveredStation[] {
  if (buf.length < 12) return [];
  const questionCount = buf.readUInt16BE(4);
  const answerCount = buf.readUInt16BE(6);
  const authorityCount = buf.readUInt16BE(8);
  const additionalCount = buf.readUInt16BE(10);

  let offset = 12;
  for (let index = 0; index < questionCount; index += 1) {
    const question = readName(buf, offset);
    if (question.next > buf.length) return [];
    offset = question.next + 4;
  }

  const records: DnsRecord[] = [];
  const recordCount = answerCount + authorityCount + additionalCount;
  for (let index = 0; index < recordCount; index += 1) {
    if (offset + 10 > buf.length) break;
    const name = readName(buf, offset);
    offset = name.next;
    if (offset + 10 > buf.length) break;
    const type = buf.readUInt16BE(offset);
    offset += 2;
    offset += 2; // class
    offset += 4; // ttl
    const length = buf.readUInt16BE(offset);
    offset += 2;
    if (offset + length > buf.length) break;
    records.push({
      name: name.name,
      type,
      data: buf.subarray(offset, offset + length),
      offset,
      length,
    });
    offset += length;
  }

  const srvByName = new Map<string, { port: number; target: string }>();
  const txtByName = new Map<string, Record<string, string>>();
  const addressByName = new Map<string, string>();

  for (const record of records) {
    if (record.type === DNS_TYPE_SRV && record.length >= 6) {
      const port = buf.readUInt16BE(record.offset + 4);
      const target = readName(buf, record.offset + 6);
      srvByName.set(record.name, { port, target: target.name });
      continue;
    }
    if (record.type === DNS_TYPE_TXT) {
      txtByName.set(record.name, parseTxtRecord(record.data));
      continue;
    }
    if (record.type === DNS_TYPE_A && record.length === 4) {
      addressByName.set(
        record.name,
        `${record.data[0]}.${record.data[1]}.${record.data[2]}.${record.data[3]}`,
      );
    }
  }

  const stations = new Map<string, DiscoveredStation>();
  for (const [name, srv] of srvByName) {
    const txt = txtByName.get(name) ?? txtByName.get(srv.target) ?? {};
    const deviceId = txt.deviceId ?? txt.device_id;
    const platform = txt.platform;
    const host = addressByName.get(srv.target) ?? addressByName.get(name);
    if (deviceId === undefined || platform === undefined || host === undefined) {
      continue;
    }
    const key = `${deviceId}:${host}:${srv.port}`;
    if (!stations.has(key)) {
      stations.set(key, { deviceId, platform, host, port: srv.port });
    }
  }

  return [...stations.values()];
}

export interface DiscoverOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function discoverYandexStations(
  options: DiscoverOptions = {},
): Promise<DiscoveredStation[]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = options.signal;
  if (signal?.aborted) return [];

  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredStation>();
    let socket: ReturnType<typeof createSocket> | null = null;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      if (socket !== null) {
        try {
          socket.close();
        } catch {
          // сокет уже закрыт
        }
      }
      resolve([...found.values()]);
    };

    try {
      socket = createSocket({ type: "udp4", reuseAddr: true });
    } catch {
      resolve([]);
      return;
    }

    timer = setTimeout(finish, timeoutMs);
    signal?.addEventListener("abort", finish, { once: true });

    socket.on("error", finish);
    socket.on("message", (message) => {
      for (const station of parseMdnsPacket(message)) {
        found.set(`${station.deviceId}:${station.host}:${station.port}`, station);
      }
    });
    socket.on("listening", () => {
      if (socket === null) return;
      try {
        socket.setMulticastTTL(255);
        socket.addMembership(MULTICAST_ADDRESS);
      } catch {
        // multicast может быть недоступен в контейнере
      }
      try {
        socket.send(buildQuery(), MULTICAST_PORT, MULTICAST_ADDRESS);
      } catch {
        finish();
      }
    });

    try {
      socket.bind();
    } catch {
      finish();
    }
  });
}

function buildQuery(): Buffer {
  const labels = SERVICE_NAME.split(".");
  const parts: Buffer[] = [];
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0, 2);
  header.writeUInt16BE(1, 4);
  parts.push(header);
  for (const label of labels) {
    const encoded = Buffer.from(label, "utf8");
    parts.push(Buffer.from([encoded.length]), encoded);
  }
  parts.push(Buffer.from([0]));
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(DNS_TYPE_PTR, 0);
  tail.writeUInt16BE(DNS_CLASS_IN, 2);
  parts.push(tail);
  return Buffer.concat(parts);
}

function parseTxtRecord(data: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  let offset = 0;
  while (offset < data.length) {
    const length = data[offset] ?? 0;
    offset += 1;
    if (length === 0) continue;
    if (offset + length > data.length) break;
    const entry = data.toString("utf8", offset, offset + length);
    offset += length;
    const separator = entry.indexOf("=");
    if (separator <= 0) continue;
    result[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  return result;
}

function readName(
  buffer: Buffer,
  start: number,
): { name: string; next: number } {
  const labels: string[] = [];
  let offset = start;
  let next = -1;
  let jumped = false;
  let hops = 0;

  while (offset < buffer.length) {
    hops += 1;
    if (hops > 128) break;
    const length = buffer[offset] ?? 0;
    if (length === 0) {
      if (!jumped) next = offset + 1;
      break;
    }
    if ((length & 0xc0) === 0xc0) {
      if (offset + 1 >= buffer.length) {
        if (!jumped) next = offset + 2;
        break;
      }
      const pointer = ((length & 0x3f) << 8) | (buffer[offset + 1] ?? 0);
      if (!jumped) next = offset + 2;
      jumped = true;
      offset = pointer;
      continue;
    }
    if (offset + 1 + length > buffer.length) {
      if (!jumped) next = buffer.length;
      break;
    }
    labels.push(buffer.toString("utf8", offset + 1, offset + 1 + length));
    offset += 1 + length;
    if (!jumped) next = offset;
  }

  return {
    name: labels.join("."),
    next: next === -1 ? Math.min(offset, buffer.length) : next,
  };
}
