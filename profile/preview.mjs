// Writes preview.html: the README in light and dark at GitHub's width, with every card inlined.
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const readme = await readFile(new URL('README.md', root), 'utf8');
async function column(mode, bg) {
  let html = readme.replace(/<picture>.*?<img src="(.*?)-light\.svg" (.*?)><\/picture>/g, `<img src="$1-${mode}.svg" $2>`);
  for (const [, file] of [...html.matchAll(/src="(profile\/cards\/.*?)"/g)]) {
    const data = (await readFile(new URL(file, root))).toString('base64');
    html = html.replace(`src="${file}"`, `src="data:image/svg+xml;base64,${data}"`);
  }
  return `<section style="background:${bg}">${html}</section>`;
}
await writeFile(new URL('preview.html', root), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Profile preview</title>
<style>body{margin:0}section{padding:24px 12px}section>p{max-width:846px;margin:0 auto 16px}img{vertical-align:top;max-width:100%}</style>
${await column('dark', '#0d1117')}${await column('light', '#ffffff')}`);
console.log('Wrote preview.html');
