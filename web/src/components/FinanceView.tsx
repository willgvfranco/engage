import { useEffect, useState } from 'react';
import { LEVEL_LABEL, ago, api, tokens, usd, type AppState, type Budgets, type ModelTier } from '../api.ts';
import { CrewAvatar } from './CrewAvatar.tsx';

const FIELDS: Array<{ key: keyof Budgets; label: string; hint: string; step: number }> = [
  { key: 'window5hUsd', label: 'Janela de 5h (US$)', hint: 'Espelha o limite de sessão do plano', step: 0.5 },
  { key: 'dailyUsd', label: 'Por dia (US$)', hint: 'Soma do dia inteiro', step: 0.5 },
  { key: 'projectUsd', label: 'Por projeto (US$)', hint: 'Total gasto num projeto', step: 0.5 },
  { key: 'perRunUsd', label: 'Por execução (US$)', hint: 'Acima disso o disjuntor derruba o agente', step: 0.25 },
  { key: 'maxToolCalls', label: 'Ações por execução', hint: 'Detector de loop', step: 10 },
  { key: 'maxConcurrent', label: 'Agentes ao mesmo tempo', hint: 'De 1 a 6', step: 1 },
];

export function FinanceView({ state, onChanged }: { state: AppState; onChanged: () => void }) {
  const f = state.finance;
  const [draft, setDraft] = useState<Budgets>(f.budgets);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const names = new Map(state.projects.map((p) => [p.id, p.name]));
  const agentNames = new Map(state.agents.map((a) => [a.id, a.name]));
  const financeRunning = state.runs.some((r) => r.agentId === 'finance' && (r.status === 'running' || r.status === 'queued'));

  useEffect(() => setDraft(f.budgets), [f.budgets]);
  useEffect(() => {
    if (!financeRunning) setAsking(false);
  }, [financeRunning]);

  const dirty = FIELDS.some((x) => draft[x.key] !== f.budgets[x.key]);
  const maxAgent = Math.max(0.0001, ...f.byAgent.map((a) => a.usd));
  const maxHour = Math.max(0.0001, ...f.byHour.map((h) => h.usd));
  const hours = Array.from({ length: 24 }, (_, i) => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000 - (23 - i) * 3_600_000;
    return { hour, usd: f.byHour.find((h) => h.hour === hour)?.usd ?? 0 };
  });

  return (
    <div className="finance">
      <header className="finance-head">
        <CrewAvatar agentId="finance" model={f.overrides.finance ?? 'haiku'} size={56} working={financeRunning} />
        <div>
          <h1>Tesouraria</h1>
          <p className="muted">
            Valores estimados a preço de API. No plano Pro nada é cobrado por token: o número serve para comparar agentes e não estourar o limite do plano.
          </p>
        </div>
      </header>

      <div className="gauges">
        <Gauge label="Janela de 5h" value={f.window5h} max={f.budgets.window5hUsd} />
        <Gauge label="Hoje" value={f.today} max={f.budgets.dailyUsd} />
        <div className={`gauge level-card level-${f.level}`}>
          <span className="muted">Nível</span>
          <strong>{LEVEL_LABEL[f.level]}</strong>
          <span className="small">
            {f.minutesLeft === null
              ? 'Sem consumo na última hora.'
              : f.minutesLeft === 0
                ? 'Orçamento da janela esgotado.'
                : f.minutesLeft > 300
                  ? 'Nesse ritmo, a janela de 5h renova antes de estourar.'
                  : `Nesse ritmo, a janela estoura em ~${f.minutesLeft} min.`}
          </span>
          <span className="small muted">
            {f.running} trabalhando · {f.queued} na fila · máx. {f.concurrency} simultâneos agora
          </span>
        </div>
      </div>

      <section className="card">
        <h2>Regras do Finanças</h2>
        <ol className="rules">
          <li><b>80%</b> aviso na barra do topo.</li>
          <li><b>90%</b> novas execuções sobem rebaixadas (vermelho → azul → amarelo) e no máximo 2 ao mesmo tempo.</li>
          <li><b>95%</b> só tripulantes essenciais trabalham, um de cada vez. O Designer espera.</li>
          <li><b>100%</b> ninguém começa nada e chega um pedido de orçamento na caixa de aprovações.</li>
          <li><b>Disjuntor</b> derruba a execução que passar do limite por execução ou do número de ações.</li>
        </ol>
      </section>

      <div className="finance-grid">
        <section className="card">
          <h2>Por tripulante (hoje)</h2>
          {f.byAgent.length === 0 && <p className="muted">Nenhum gasto hoje.</p>}
          {f.byAgent.map((a) => (
            <div key={a.key ?? 'x'} className="bar-row">
              <span className="bar-label">{agentNames.get(a.key ?? '') ?? a.key}</span>
              <span className="bar">
                <span style={{ width: `${(a.usd / maxAgent) * 100}%` }} />
              </span>
              <span className="bar-value">
                {usd(a.usd)} <small className="muted">{tokens(a.tokens)} · {a.runs}x</small>
              </span>
            </div>
          ))}
        </section>

        <section className="card">
          <h2>Últimas 24 horas</h2>
          <div className="hours" role="img" aria-label="Gasto por hora nas últimas 24 horas">
            {hours.map((h) => (
              <span key={h.hour} title={`${new Date(h.hour).getHours()}h · ${usd(h.usd)}`} style={{ height: `${Math.max(2, (h.usd / maxHour) * 100)}%` }} />
            ))}
          </div>
          <div className="hours-axis muted small">
            <span>-24h</span>
            <span>agora</span>
          </div>
          <h2 className="mt">Por projeto (7 dias)</h2>
          {f.byProject.length === 0 && <p className="muted">Nenhum projeto com gasto.</p>}
          {f.byProject.map((p) => (
            <div key={p.key ?? 'none'} className="kv-row">
              <span>{p.key ? names.get(p.key) ?? p.key : 'Sem projeto (Finanças)'}</span>
              <span>
                {usd(p.usd)} <small className="muted">{p.runs} execuções</small>
              </span>
            </div>
          ))}
        </section>

        <section className="card">
          <h2>Patentes</h2>
          <p className="muted small">Valem para as próximas execuções. Sob pressão de orçamento, o Finanças rebaixa um nível.</p>
          {state.agents.map((a) => {
            const current = f.overrides[a.id] ?? a.model;
            return (
              <div key={a.id} className="rank-row">
                <CrewAvatar agentId={a.id} model={current} size={28} />
                <span>{a.name}</span>
                <select
                  value={f.overrides[a.id] ?? ''}
                  onChange={(e) => api.setModel(a.id, (e.target.value || null) as ModelTier | null).then(onChanged)}
                  aria-label={`Patente de ${a.name}`}
                >
                  <option value="">padrão ({a.model})</option>
                  <option value="opus">opus · vermelho</option>
                  <option value="sonnet">sonnet · azul</option>
                  <option value="haiku">haiku · amarelo</option>
                </select>
              </div>
            );
          })}
        </section>

        <section className="card">
          <h2>Orçamentos</h2>
          <form
            className="budget-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setSaving(true);
              await api.setBudgets(draft).finally(() => setSaving(false));
              onChanged();
            }}
          >
            {FIELDS.map((x) => (
              <label key={x.key}>
                <span>{x.label}</span>
                <input
                  type="number"
                  min={0}
                  step={x.step}
                  value={draft[x.key]}
                  onChange={(e) => setDraft({ ...draft, [x.key]: Number(e.target.value) })}
                />
                <small className="muted">{x.hint}</small>
              </label>
            ))}
            <button className="btn btn-primary" disabled={!dirty || saving}>
              {saving ? 'Salvando…' : 'Salvar orçamentos'}
            </button>
          </form>
        </section>
      </div>

      <section className="card briefing">
        <div className="briefing-head">
          <h2>Relatório do Finanças</h2>
          <button
            className="btn btn-small"
            disabled={asking || financeRunning}
            onClick={() => {
              setAsking(true);
              void api.briefing().then(onChanged);
            }}
          >
            {asking || financeRunning ? 'Escrevendo…' : 'Pedir resumo (Haiku)'}
          </button>
        </div>
        {f.briefing ? (
          <>
            <pre className="doc">{f.briefing.text}</pre>
            <small className="muted">{ago(f.briefing.at)}</small>
          </>
        ) : (
          <p className="muted">O Finanças escreve um resumo curto de para onde foram os tokens. Custa poucos centavos estimados.</p>
        )}
      </section>
    </div>
  );
}

function Gauge({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = Math.min(100, (value / Math.max(0.0001, max)) * 100);
  const tone = pct >= 100 ? 'halt' : pct >= 90 ? 'downgrade' : pct >= 80 ? 'warn' : 'ok';
  return (
    <div className={`gauge level-${tone}`}>
      <span className="muted">{label}</span>
      <strong>{usd(value)}</strong>
      <span className="meter big" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="small muted">
        {Math.round(pct)}% de {usd(max)}
      </span>
    </div>
  );
}
