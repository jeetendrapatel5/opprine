import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { formatDate } from './request-format.js'

const fileName = 'RequestRow.jsx'
const source = readFileSync(new URL(fileName, import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(`${source}\nexport { Answer, Timeline }`, {
  fileName,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
})
const exports = {}
const requireFromTest = createRequire(import.meta.url)
const mocks = {
  '@/lib/utils': { cn: (...classes) => classes.filter(Boolean).join(' ') },
  '@/hooks/useClientRequests': {},
  './RequestAttachmentGallery': { default: () => null },
  './RequestEditor': {},
  './request-ui': { labelClass: '' },
}
runInNewContext(outputText, {
  exports,
  require: (id) => mocks[id] ?? requireFromTest(id),
}, { filename: fileName })
const { Answer, Timeline } = exports

const request = {
  id: 'file-request',
  status: 'ACCEPTED',
  type: 'FILE',
  submittedAt: '2026-12-05T12:00:00Z',
  acceptedAt: '2026-12-05T13:00:00Z',
}

test('accepted file answers show only the answered date', () => {
  const html = renderToStaticMarkup(createElement(Fragment, null,
    createElement(Answer, { request, projectId: 'project' }),
    createElement(Timeline, { request }),
  ))
  assert.ok(html.includes(`Answered ${formatDate(request.submittedAt)}`))
  assert.doesNotMatch(html, /Accepted /)
})

test('the acceptance date is available for other request types and file answers without a submission date', () => {
  for (const changes of [{ type: 'TEXT' }, { type: 'APPROVAL' }, { submittedAt: null }]) {
    const html = renderToStaticMarkup(createElement(Timeline, { request: { ...request, ...changes } }))
    assert.ok(html.includes(`Accepted ${formatDate(request.acceptedAt)}`))
  }
})
