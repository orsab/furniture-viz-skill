import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
 import asc from 'assemblyscript/asc';
import Ajv from 'ajv';
import standalone from 'ajv/dist/standalone/index.js';
import schema from '../lib/schema.json' with {type:'json'};

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
await mkdir(new URL('../assets/',import.meta.url), {recursive:true});
const validator = new Ajv({code:{source:true}, strict:true});
const validate = standalone(validator, validator.compile(schema));
const shared = {absWorkingDir:root,bundle:true,minify:true,logLevel:'warning',legalComments:'inline'};
await Promise.all([
  build({...shared,stdin:{contents:validate,resolveDir:root,sourcefile:'furniture-validator.cjs'},platform:'node',format:'cjs',outfile:'assets/check.cjs'}),
   asc.main(['app/engine/renderer.ts', 'app/engine/surfaces.ts', '--baseDir', root,
     '--runtime', 'stub', '--optimize', '--outFile', 'assets/renderer.wasm'], { stderr: process.stderr })
     .then(({ error }) => { if (error) throw error; }),
   build({...shared,entryPoints:['app/viewer.mjs'],platform:'browser',format:'iife',target:'es2022',outfile:'assets/viewer.js',loader:{'.glsl':'text','.hdr':'base64'},define:{'process.env.NODE_ENV':'"production"'}}),
  build({...shared,entryPoints:['app/studio.css'],outfile:'assets/studio.css'}),
  (async () => {
    const thirdParty = await Promise.all(['three','ajv'].map(async pkg => {
      const path = pkg === 'three' ? new URL('../node_modules/three/LICENSE',import.meta.url) : require.resolve('ajv/LICENSE');
      return `${pkg}\n${await readFile(path,'utf8')}`;
    }));
     for (const file of ['LICENSE', 'NOTICE']) {
       thirdParty.push(`AssemblyScript ${file}\n${await readFile(require.resolve(`assemblyscript/${file}`), 'utf8')}`);
     }
    thirdParty.push('Living-room HDRI: Lebombo by Greg Zaal, Poly Haven (CC0 1.0).\nhttps://polyhaven.com/a/lebombo\nhttps://creativecommons.org/publicdomain/zero/1.0/');
    await writeFile(new URL('../assets/THIRD-PARTY.txt',import.meta.url), thirdParty.join('\n\n'));
  })()
]);
 console.log('Compiled WebAssembly renderer, offline viewer and standalone schema validator in assets/.');
