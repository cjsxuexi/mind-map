import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8')
const requestedTitle = '\u5f53\u524d\u7f16\u8f91\u5668\u5185\u5bb9\u4e0e\u6307\u5b9acommitID\u7684\u5dee\u5f02'

test('version diff controls expose only current and last presets', () => {
  assert.match(html, /<option value="current">current<\/option>/)
  assert.match(html, /<option value="last">last<\/option>/)
  assert.match(html, new RegExp(requestedTitle))
  assert.match(html, /placeholder="commitID"/)
  assert.doesNotMatch(html, /基线 ref/)
  assert.doesNotMatch(html, /diff-current-name/)
  assert.doesNotMatch(html, /diff-ref-box/)
  assert.doesNotMatch(html, /当前提交（current）/)
  assert.doesNotMatch(html, /上次提交（last）/)
})

test('editor entry keeps the workbench view and exposes the classic editor separately', () => {
  assert.match(html, /<base href="\/"\/>/)
  assert.match(html, /id="editor" href="\.\/editor\/"/)
  assert.match(html, /id="classicEditor" href="\.\/editor-classic\/"/)
})

test('recall controls are isolated from the SMM document', () => {
  assert.match(html, /id="recallTab"[^>]*hidden/)
  assert.match(html, /id="recallPane"/)
  assert.match(html, /id="recallQueue"/)
  assert.match(html, /id="studyReveal"/)
  assert.match(html, /id="studyStop"/)
  assert.match(html, /复习记录只保存在当前浏览器，不写入 \.smm 文件/)
})
