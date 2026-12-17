import test from 'node:test';
import assert from 'node:assert/strict';
import { pickFlutterIsolateId, readWidgetSummary, summarizeWidgetTree, vmServiceHttpBase } from './flutterVm';

test('vmServiceHttpBase strips the websocket suffix and auth query', () => {
  assert.equal(
    vmServiceHttpBase('ws://127.0.0.1:8181/AbCd=/ws?token=secret'),
    'http://127.0.0.1:8181/AbCd='
  );
  assert.equal(vmServiceHttpBase('http://127.0.0.1:1/ws'), null);
});

test('pickFlutterIsolateId prefers a main isolate from either envelope', () => {
  assert.equal(
    pickFlutterIsolateId({
      result: {
        isolates: [
          { id: 'isolates/1', name: 'helper' },
          { id: 'isolates/2', name: 'main.dart' },
        ],
      },
    }),
    'isolates/2'
  );
  assert.equal(pickFlutterIsolateId({ isolates: [{ id: 'isolates/9', name: 'flutter' }] }), 'isolates/9');
  assert.equal(pickFlutterIsolateId({}), null);
});

test('summarizeWidgetTree truncates and unwraps a result envelope', () => {
  assert.equal(summarizeWidgetTree({ result: 'Column' }), 'Column');
  assert.equal(summarizeWidgetTree({ result: null }), '');
  const long = summarizeWidgetTree({ result: 'x'.repeat(40) }, 8);
  assert.equal(long, 'xxxxxxxx…');
});

test('readWidgetSummary asks getVM then the inspector extension', async () => {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('/getVM')) {
      return new Response(JSON.stringify({ isolates: [{ id: 'isolates/1', name: 'main' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ result: { description: 'Scaffold' } }), { status: 200 });
  };
  const summary = await readWidgetSummary('ws://127.0.0.1:9/token/ws', fetchImpl);
  assert.match(summary, /Scaffold/);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /isolateId=isolates%2F1/);
});
