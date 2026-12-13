import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const fileName = 'MilestoneUpdateFeed.jsx'
const source = readFileSync(new URL(fileName, import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  fileName,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
})
const exports = {}
runInNewContext(outputText, { exports, require: createRequire(import.meta.url) }, { filename: fileName })
const MilestoneUpdateFeed = exports.default

function findEntry(html, message) {
  const entry = html.match(/<li\b[^>]*>[\s\S]*?<\/li>/g)?.find((row) => row.includes(message))
  assert.ok(entry, `Missing feed entry for ${message}`)
  return entry
}

test('the same conversation keeps each update author when the viewer changes', () => {
  const updates = [
    { id: 'first', note: 'First note', createdAt: '2026-12-01', author: { id: 'a', name: 'Asha' } },
    { id: 'second', note: 'Second note', createdAt: '2026-12-02', author: { id: 'b', name: 'Ben' } },
  ]

  const asAsha = renderToStaticMarkup(createElement(MilestoneUpdateFeed, {
    updates, currentUserId: 'a', freelancerName: 'Asha',
  }))
  assert.match(findEntry(asAsha, 'First note'), />You</)
  assert.match(findEntry(asAsha, 'Second note'), />Ben</)

  const asBen = renderToStaticMarkup(createElement(MilestoneUpdateFeed, {
    updates, currentUserId: 'b', freelancerName: 'Ben',
  }))
  assert.match(findEntry(asBen, 'First note'), />Asha</)
  assert.match(findEntry(asBen, 'Second note'), />You</)
})

test('old updates use the fallback and client messages keep the client label', () => {
  const html = renderToStaticMarkup(createElement(MilestoneUpdateFeed, {
    updates: [{ id: 'old', note: 'Old note', createdAt: '2026-12-01', author: null }],
    messages: [{ id: 'client', content: 'Client reply', createdAt: '2026-12-02' }],
    freelancerName: 'Fallback name',
    clientName: 'Cleo',
  }))

  const oldEntry = findEntry(html, 'Old note')
  assert.match(oldEntry, />Fallback name</)
  assert.doesNotMatch(oldEntry, />Client</)

  const clientEntry = findEntry(html, 'Client reply')
  assert.match(clientEntry, />Cleo</)
  assert.match(clientEntry, />Client</)
})
