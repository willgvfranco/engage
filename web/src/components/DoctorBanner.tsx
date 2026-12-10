import { useState } from 'react';
import type { Doctor } from '../api.ts';

export function DoctorBanner({ doctor, onRecheck }: { doctor: Doctor | null; onRecheck: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  if (!doctor) return null;
  const problems: Array<{ text: string; fix?: string }> = [];
  if (!doctor.claudeBin) problems.push({ text: 'CLI do Claude não encontrado.', fix: 'irm https://claude.ai/install.ps1 | iex' });
  else if (!doctor.claudeLoggedIn) problems.push({ text: 'CLI do Claude sem login: os agentes não conseguem trabalhar.', fix: `& "${doctor.claudeBin}" auth login` });
  if (!doctor.gh) problems.push({ text: 'GitHub CLI (gh) não instalado: necessário só na hora de enviar ao GitHub.', fix: 'winget install GitHub.cli' });
  else if (!doctor.ghLoggedIn) problems.push({ text: 'GitHub CLI sem login.', fix: 'gh auth login' });
  if (!doctor.git) problems.push({ text: 'git não encontrado.' });
  if (!problems.length) return null;

  return (
    <div className="doctor" role="status">
      <div className="doctor-list">
        {problems.map((p) => (
          <div key={p.text} className="doctor-item">
            <span>{p.text}</span>
            {p.fix && <code>{p.fix}</code>}
          </div>
        ))}
      </div>
      <button
        className="btn btn-small"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          onRecheck().finally(() => setBusy(false));
        }}
      >
        {busy ? 'Verificando…' : 'Verificar de novo'}
      </button>
    </div>
  );
}
