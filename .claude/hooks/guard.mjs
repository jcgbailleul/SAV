import fs from 'node:fs';

const raw = fs.readFileSync(0, 'utf8').trim();
if (!raw) process.exit(0);

const event = JSON.parse(raw);
const tool = event.tool_name || '';
const input = event.tool_input || {};

const block = (reason) => {
  console.error(`[GUARD BLOQUÉ] ${reason}`);
  process.exit(2);
};

// 1. Blocage sur Edit / Write : chemins protégés et secrets
if (tool === 'Edit' || tool === 'Write') {
  const path = String(input.file_path || '').replace(/\\/g, '/');
  const protectedPatterns = [
    /(^|\/)\.env($|\.(?!example$))/,
    /(^|\/)cas(-hors-echantillon)?\//,
    /(^|\/)data\/referentiel\//,
    /(^|\/)docs\/grille-(evaluation|brouillons)\.md$/,
    /(^|\/)prompts\/brouillon-v1\.md$/,
  ];
  if (protectedPatterns.some((re) => re.test(path))) {
    block(`Modification interdite sur le chemin protégé : ${path}`);
  }
}

// 2. Blocage sur Bash : lecture .env ou contournement vers dossiers figés
if (tool === 'Bash') {
  const cmd = String(input.command || '');
  if (/(^|\s)\.env(\s|$|\.(?!example\b))/.test(cmd)) {
    block('Accès aux fichiers .env interdit via Bash.');
  }
  if (/(>|>>|\brm\b|\bmv\b|\bcp\b|\bsed\s+-i\b).*(cas\/|cas-hors-echantillon\b|data\/referentiel\/|docs\/grille-(evaluation|brouillons)\.md|prompts\/brouillon-v1\.md)/.test(cmd)) {
    block('Écriture/suppression interdite dans cas/, cas-hors-echantillon/, data/referentiel/, les grilles figées docs/grille-*.md ou le prompt figé prompts/brouillon-v1.md.');
  }
}

process.exit(0);
