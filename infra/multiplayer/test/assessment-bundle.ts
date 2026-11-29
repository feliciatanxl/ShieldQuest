import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { competencies } from '../../../src/multiplayer/assessment'
import { controlledForm } from '../src/controlledForms'

const output = fileURLToPath(new URL('../../../dist/', import.meta.url))
const files = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && /\.(?:html|js|mjs|css|json|tmj|map|txt|svg)$/i.test(entry.name))
const fingerprints = competencies.flatMap(competency => {
  const form = controlledForm(competency)
  return [form.scenario, ...form.questions.map(question => question.id), ...form.questions.flatMap(question => question.choices.map(choice => choice.id))]
})
const practice = []
let maps = 0
for (const file of files) {
  const data = await readFile(join(file.parentPath, file.name), 'utf8')
  if (file.name.endsWith('.map')) maps++
  if (data.includes('minimart-spot-v1') && data.includes('A calm pause keeps everyone safe')) practice.push(file.name)
  assert.ok(!data.includes('LOCAL_FACILITATOR_TOKENS') && !data.includes('LOCAL_CHAPTER_FIXTURE'), 'Development fixtures appeared in ' + file.name)
  assert.ok(!fingerprints.some(fragment => data.includes(fragment)), 'Controlled content appeared in ' + file.name)
}
assert.ok(practice.length, 'Practice fingerprint not found. Check that the normal frontend build was inspected.')
console.log(JSON.stringify({ publicTextAssets: files.length, sourceMaps: maps, practiceChunks: practice, controlledFormFingerprints: 0 }))
