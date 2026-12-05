import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Exercise production entry points with the candidate present only inside this test directory.
export function stageExample(directory) {
  const root=path.resolve(import.meta.dirname,'../..')
  for (const file of ['lib','SOUL.md','package.json','assets/persona-markdown.js']) {
    const dest=path.join(directory,file)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.cpSync(path.join(root,file),dest,{recursive:true})
  }
  fs.copyFileSync(path.join(root,'tools/fixtures/plugins/shellprobe-example.mjs'),path.join(directory,'lib/plugins/shellprobe.mjs'))
  const file=path.join(directory,'lib/whale-plugins.mjs')
  const original=fs.readFileSync(file,'utf8')
  const registered=original.replace(/const extensions = \[/,"import candidate from './plugins/shellprobe.mjs'\nconst extensions = [candidate,")
  assert.notEqual(registered,original)
  fs.writeFileSync(file,registered)
  return name=>import(pathToFileURL(path.join(directory,'lib',name+'.mjs')))
}
