import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGtmScriptUrl,
  initGoogleTagManager,
  parseGtmContainerId,
} from './gtm';

test('GTM loader: valida estritamente o ID do contêiner e bloqueia entradas inválidas ou maliciosas', () => {
  assert.equal(parseGtmContainerId('gtm-ab12cd34'), 'GTM-AB12CD34');
  assert.equal(parseGtmContainerId('  GTM-W9XYZ12  '), 'GTM-W9XYZ12');
  assert.equal(parseGtmContainerId(''), null);
  assert.equal(parseGtmContainerId(undefined), null);
  assert.equal(parseGtmContainerId('GTM-123"<script>'), null);
  assert.equal(parseGtmContainerId('javascript:alert(1)'), null);

  assert.equal(
    buildGtmScriptUrl('GTM-AB12CD34'),
    'https://www.googletagmanager.com/gtm.js?id=GTM-AB12CD34'
  );
  assert.equal(buildGtmScriptUrl('invalid'), null);
});

test('GTM loader: inicializa dataLayer de forma idempotente e nunca injeta script sem ID válido', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;

  const appendedScripts: Array<Record<string, unknown>> = [];
  const dataLayer: Array<Record<string, unknown>> = [];

  const mockDocument = {
    getElementById(id: string) {
      return appendedScripts.find((s) => s.id === id) || null;
    },
    createElement() {
      const attrs: Record<string, string> = {};
      return {
        attrs,
        setAttribute(k: string, v: string) {
          attrs[k] = v;
        },
      };
    },
    head: {
      appendChild(el: Record<string, unknown>) {
        appendedScripts.push(el);
      },
    },
  };

  (globalThis as { window?: unknown }).window = { dataLayer };
  (globalThis as { document?: unknown }).document = mockDocument;

  try {
    assert.equal(initGoogleTagManager(undefined), false);
    assert.equal(appendedScripts.length, 0);

    assert.equal(initGoogleTagManager('GTM-TEST1234'), true);
    assert.equal(appendedScripts.length, 1);
    assert.equal(appendedScripts[0].async, true);
    assert.equal(
      appendedScripts[0].src,
      'https://www.googletagmanager.com/gtm.js?id=GTM-TEST1234'
    );
    assert.equal(dataLayer.length, 1);
    assert.equal(dataLayer[0].event, 'gtm.js');

    // Second call must be a safe no-op (idempotent)
    assert.equal(initGoogleTagManager('GTM-TEST1234'), false);
    assert.equal(appendedScripts.length, 1);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});
