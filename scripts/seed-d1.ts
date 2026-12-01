/**
 * Peuple D1 avec les articles de départ (mêmes données que `server/seed.ts`).
 *
 *   npx wrangler d1 execute cmcb --remote --file=worker/schema.sql
 *   npm run seed:d1            (ajoute -- --local pour la base de développement)
 *
 * Le script génère un fichier SQL temporaire puis l'exécute via Wrangler, ce qui
 * évite d'ouvrir un tunnel HTTP vers D1 et laisse Wrangler gérer l'authentification.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SEED_ARTICLES } from '../server/seed.js';

/** Échappe une chaîne pour un littéral SQL, y compris le JSON qui contient des quotes. */
const sql = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const statements: string[] = [];
for (const article of SEED_ARTICLES) {
  statements.push(
    `INSERT OR IGNORE INTO articles (id,expertise_id,image,status,created_at,updated_at,published_at) VALUES (` +
    [article.id, article.expertiseId, article.image, article.status, article.createdAt, article.updatedAt, article.publishedAt]
      .map(v => (v === null ? 'NULL' : sql(v))).join(',') + ');',
  );
  for (const [lang, body] of Object.entries(article.translations)) {
    if (!body) continue;
    statements.push(
      `INSERT OR IGNORE INTO article_translations (article_id,lang,body) VALUES (${sql(article.id)},${sql(lang)},${sql(JSON.stringify(body))});`,
    );
  }
}
statements.push("INSERT OR REPLACE INTO meta (key,value) VALUES ('articles_seeded','1');");

// Chaque instruction doit tenir sur une seule ligne : D1 exécute ligne par ligne.
const file = path.join(tmpdir(), `cmcb-seed-${Date.now()}.sql`);
writeFileSync(file, statements.join('\n') + '\n', 'utf8');
const remote = !process.argv.includes('--local');
// Windows : `npx` est un script .cmd, que execFileSync ne résout pas sans interpréteur
// (sinon : spawnSync npx ENOENT). On appelle donc le wrangler local directement.
const wranglerBin = path.resolve('node_modules', 'wrangler', 'bin', 'wrangler.js');
const useLocal = existsSync(wranglerBin);
const [command, args] = useLocal
  ? [process.execPath, [wranglerBin]]
  : [process.platform === 'win32' ? 'npx.cmd' : 'npx', []];
try {
  execFileSync(command, [
    ...args,
    'd1', 'execute', 'cmcb',
    ...(remote ? ['--remote'] : ['--local']),
    '--file', file, '--yes',
  ], { stdio: 'inherit' });
  console.log(`\n${SEED_ARTICLES.length} article(s) inséré(s) dans D1 (${remote ? 'distant' : 'local'}).`);
} finally {
  unlinkSync(file);
}
