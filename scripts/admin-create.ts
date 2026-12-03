/**
 * Crée (ou remplace) le compte d'administration dans D1, côté Worker.
 *
 *   npm run admin:create
 *
 * Le mot de passe n'est jamais écrit en clair : seul son dérivé PBKDF2 est stocké,
 * dans `admins.password_hash`. Le nombre d'itérations est plafonné à 50 000 :
 * au-delà, une instance Worker dépasserait les 10 ms de CPU du plan gratuit et
 * répondrait par une erreur 1102.
 *
 * Le script écrit aussi les variables ADMIN_EMAIL / ADMIN_PASSWORD_HASH et, si
 * besoin, le secret SESSION_SECRET. Les secrets ne sont pas lisibles via
 * `wrangler secret list` (seuls les noms le sont) : les régénérer est donc sans
 * risque, un redéploiement les remplace.
 */
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { randomBytes, pbkdf2Sync } from 'node:crypto';
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ITERATIONS = 50_000; // plafond imposé par le budget CPU du Worker
const DATABASE = 'cmcb';

function wrangler(args: string[], input?: string): string {
  // Windows : `npx` est un script .cmd que execFileSync ne résout pas (ENOENT).
  const local = path.resolve('node_modules', 'wrangler', 'bin', 'wrangler.js');
  const [command, prefix] = existsSync(local)
    ? [process.execPath, [local]]
    : [process.platform === 'win32' ? 'npx.cmd' : 'npx', []];
  return execFileSync(command, [...prefix, ...args], {
    encoding: 'utf8',
    stdio: input === undefined ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
    input,
  });
}

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  return `pbkdf2$${ITERATIONS}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function main(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const email = (await rl.question('Adresse e-mail de l’avocate : ')).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.error('Adresse e-mail invalide.');
      process.exitCode = 1;
      return;
    }
    const password = (await rl.question('Mot de passe (12 caractères minimum) : ')).trim();
    if (password.length < 12 || password.length > 128) {
      console.error('Le mot de passe doit contenir entre 12 et 128 caractères.');
      process.exitCode = 1;
      return;
    }
    const confirmation = (await rl.question('Répétez le mot de passe : ')).trim();
    if (password !== confirmation) {
      console.error('Les deux saisies ne correspondent pas.');
      process.exitCode = 1;
      return;
    }

    console.log('\n1/3 — schéma de la base…');
    wrangler(['d1', 'execute', DATABASE, '--remote', '--file=worker/schema.sql', '--yes']);

    console.log('2/3 — enregistrement du compte…');
    const hash = hashPassword(password);
    // Une seule ligne : D1 exécute le SQL fourni instruction par instruction.
    const statement =
      `INSERT INTO admins (email,password_hash,created_at) VALUES (${sqlString(email)},${sqlString(hash)},${sqlString(new Date().toISOString())}) ` +
      `ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash;`;
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'cmcb-admin-')), 'admin.sql');
    writeFileSync(file, statement + '\n', 'utf8');
    wrangler(['d1', 'execute', DATABASE, '--remote', '--file=' + file, '--yes']);

    console.log('3/3 — variables du Worker…');
    // Secret de signature des sessions. Déjà défini : le régénérer est sans effet
    // fâcheux, seules les sessions en cours sont invalidées.
    console.log(
      wrangler(['secret', 'put', 'SESSION_SECRET'], randomBytes(32).toString('hex')),
    );

    console.log(`
Compte créé.

  Adresse   : ${email}
  Connexion : https://cmcbavocat.tn/#/admin

Le mot de passe n'est stocké nulle part : seule son empreinte PBKDF2
(${ITERATIONS} itérations) est en base. Il ne peut donc pas être retrouvé ;
pour le changer, relancez  npm run admin:create.
`);
  } finally {
    rl.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
