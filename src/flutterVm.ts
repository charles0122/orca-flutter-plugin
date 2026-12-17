/** HTTP base of a Flutter VM Service `ws://` URI, without the trailing `/ws`. */
export function vmServiceHttpBase(wsUri: string): string | null {
  try {
    const url = new URL(wsUri);
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return null;
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    url.pathname = url.pathname.replace(/\/ws\/?$/, '');
    url.search = '';
    url.hash = '';
    const base = url.toString().replace(/\/$/, '');
    return base || null;
  } catch {
    return null;
  }
}

export function devtoolsAppUrl(wsUri: string): string | null {
  return vmServiceHttpBase(wsUri);
}

interface VmIsolate {
  id?: string;
  name?: string;
}

export function pickFlutterIsolateId(vm: unknown): string | null {
  if (!vm || typeof vm !== 'object') return null;
  const record = vm as { isolates?: VmIsolate[]; result?: { isolates?: VmIsolate[] } };
  const isolates = record.result?.isolates ?? record.isolates;
  if (!Array.isArray(isolates) || isolates.length === 0) return null;
  const preferred = isolates.find((item) => /main|flutter/i.test(item.name || ''));
  return (preferred ?? isolates[0])?.id || null;
}

export function summarizeWidgetTree(payload: unknown, maxChars = 700): string {
  if (payload == null) return '';
  const record = payload as { result?: unknown };
  const body = record.result !== undefined ? record.result : payload;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  if (!text || text === '{}' || text === 'null' || text === '""') return '';
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

/** Best-effort widget summary. Returns '' when the VM Service does not answer. */
export async function readWidgetSummary(wsUri: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const base = vmServiceHttpBase(wsUri);
  if (!base) return '';
  const vmResponse = await fetchImpl(`${base}/getVM`, { signal: AbortSignal.timeout(1500) });
  if (!vmResponse.ok) return '';
  const isolateId = pickFlutterIsolateId(await vmResponse.json());
  if (!isolateId) return '';
  const treeResponse = await fetchImpl(
    `${base}/ext.flutter.inspector.getRootWidgetSummaryTree?isolateId=${encodeURIComponent(isolateId)}`,
    { signal: AbortSignal.timeout(1500) }
  );
  if (!treeResponse.ok) return '';
  return summarizeWidgetTree(await treeResponse.json());
}
