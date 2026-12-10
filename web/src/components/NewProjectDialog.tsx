import { useEffect, useRef, useState } from 'react';
import { api } from '../api.ts';

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const p = await api.createProject({ source, name: name || undefined, visibility, note: note || undefined });
      onCreated(p.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="dialog" onSubmit={submit} aria-labelledby="new-title">
        <h2 id="new-title">Receber projeto</h2>
        <p className="muted">O Engage trabalha numa cópia. A pasta original não é alterada.</p>
        <label>
          Pasta local ou URL do repositório
          <input
            ref={first}
            required
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="C:\Users\neus\develop\painel-estudos"
            spellCheck={false}
          />
        </label>
        <div className="row">
          <label>
            Nome <span className="muted">(opcional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="painel-estudos" />
          </label>
          <label>
            Visibilidade no GitHub
            <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
              <option value="private">Privado</option>
              <option value="public">Público</option>
            </select>
          </label>
        </div>
        <label>
          Recado para o PM <span className="muted">(opcional)</span>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex.: o foco é a versão mobile; o login usa Supabase."
          />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={busy || !source.trim()}>
            {busy ? 'Importando…' : 'Engage'}
          </button>
        </div>
      </form>
    </div>
  );
}
