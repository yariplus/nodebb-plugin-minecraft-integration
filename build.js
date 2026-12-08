// Compiles the ES-module sources in src/ to the CommonJS files NodeBB loads:
//   src/library.js, src/lib/**  ->  library.js, lib/**
//   src/public/js/*             ->  public/js/*
// Run with `npm run compile` after editing anything in src/.
const esbuild = require('esbuild')
const fs = require('fs')
const path = require('path')

const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(dir, entry.name)
  return entry.isDirectory() ? walk(file) : file.endsWith('.js') ? [file] : []
})

const server = walk('src').filter(file => !file.startsWith(path.join('src', 'public')))
const client = walk(path.join('src', 'public'))

Promise.all([
  esbuild.build({ entryPoints: server, outdir: '.', outbase: 'src', format: 'cjs', platform: 'node', target: 'node22' }),
  esbuild.build({ entryPoints: client, outdir: 'public', outbase: path.join('src', 'public'), target: 'es2018' }),
]).then(() => console.log(`compiled ${server.length} server and ${client.length} client files`), () => process.exit(1))
