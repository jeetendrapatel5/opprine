import test from 'node:test'
import assert from 'node:assert/strict'
import { supportsStarterCheckout } from './checkout-schema.js'

test('Pro checkout requires the STARTER enum value in the configured database', async () => {
  for (const ready of [true, false]) {
    const db = {
      $queryRaw: async (sql) => {
        assert.match(sql.join(''), /pg_catalog\.pg_enum/)
        assert.match(sql.join(''), /enumlabel = 'STARTER'/)
        return [{ ready }]
      },
    }
    assert.equal(await supportsStarterCheckout(db), ready)
  }
})
