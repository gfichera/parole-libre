import { readFileSync, writeFileSync } from 'node:fs';

const source = process.argv[2];
const target = new URL('./web/index.html', import.meta.url);
if (!source) throw new Error('Indique le chemin de Lexique383.tsv.');

const rows = readFileSync(source, 'utf8').trimEnd().split(/\r?\n/);
const columns = rows[0].replace(/^\uFEFF/, '').split('\t');
const fields = Object.fromEntries(
  ['ortho', 'freqfilms2', 'freqlivres']
    .map(name => [name, columns.indexOf(name)])
);
if (Object.values(fields).includes(-1)) throw new Error('Colonnes de Lexique 3.83 introuvables.');

const frequencies = new Map();
for (const row of rows.slice(1)) {
  const cells = row.split('\t');
  const word = cells[fields.ortho].normalize('NFC').toLocaleLowerCase('fr').replace(/'/g, '’');
  if ((word.length < 2 && !['a', 'à', 'y', 'ô'].includes(word)) ||
      !/^\p{L}+(?:[’-]\p{L}+)*$/u.test(word)) continue;
  const films = Math.round(Number(cells[fields.freqfilms2]) * 100);
  const books = Math.round(Number(cells[fields.freqlivres]) * 100);
  if (!Number.isFinite(films) || !Number.isFinite(books)) continue;
  if (films === 0 && books === 0) continue;
  const record = frequencies.get(word) ?? [0, 0];
  record[0] += films;
  record[1] += books;
  frequencies.set(word, record);
}
if (frequencies.size < 50_000) throw new Error('Données de fréquence incomplètes.');

const ordered = [...frequencies].sort(([wordA, [filmsA, booksA]], [wordB, [filmsB, booksB]]) =>
  filmsB - filmsA || booksB - booksA || (wordA < wordB ? -1 : 1)
);
const html = readFileSync(target, 'utf8');
const block = /(<script id="completion-lexicon" type="application\/json">)[\s\S]*?(<\/script>)/;
if (!block.test(html)) throw new Error('Emplacement du lexique introuvable.');
const lexicon = { words: ordered.map(([word]) => word) };
writeFileSync(target, html.replace(block, (_, start, end) => start + JSON.stringify(lexicon) + end));
console.log(`${frequencies.size} formes classées selon leur fréquence d’usage.`);
