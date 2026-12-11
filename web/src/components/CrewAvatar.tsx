import type { ModelTier } from '../api.ts';

const SKIN: Record<string, string> = {
  pm: '#c58c62',
  qa: '#f1c9a5',
  security: '#8d5a3b',
  designer: '#e8b48f',
  releaser: '#d9a07a',
  translator: '#c48a64',
  integrator: '#e0a982',
  finance: '#f3d2b3',
};

const HAIR: Record<string, string> = {
  pm: '#2b1d14',
  qa: '#a0522d',
  security: '#111',
  designer: '#6b2fa3',
  releaser: '#d6c06b',
  translator: '#2f7f7a',
  integrator: '#2b2b2b',
  finance: '#5a5a5a',
};

/** Small pixel-style crew member; the uniform color is the model rank. */
export function CrewAvatar({ agentId, model, size = 44, working = false }: { agentId: string; model: ModelTier; size?: number; working?: boolean }) {
  return (
    <svg
      className={`avatar ${working ? 'avatar-working' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`${agentId}, uniforme ${model}`}
    >
      <rect x="0" y="0" width="16" height="16" rx="3" fill="var(--avatar-bg)" />
      {/* uniform */}
      <rect x="3" y="11" width="10" height="5" fill={`var(--rank-${model})`} />
      <rect x="3" y="11" width="10" height="1" fill="#0b0f17" opacity="0.35" />
      <rect x="9" y="12" width="2" height="2" fill="var(--pin)" />
      {/* neck and head */}
      <rect x="7" y="9" width="2" height="2" fill={SKIN[agentId] ?? '#e0b090'} />
      <rect x="5" y="3" width="6" height="7" fill={SKIN[agentId] ?? '#e0b090'} />
      {/* hair */}
      <rect x="5" y="2" width="6" height="2" fill={HAIR[agentId] ?? '#333'} />
      <rect x="4" y="3" width="1" height="3" fill={HAIR[agentId] ?? '#333'} />
      <rect x="11" y="3" width="1" height="3" fill={HAIR[agentId] ?? '#333'} />
      {/* eyes */}
      <rect x="6" y="6" width="1" height="1" fill="#111" />
      <rect x="9" y="6" width="1" height="1" fill="#111" />
      {agentId === 'designer' && <rect x="5" y="5" width="6" height="1" fill="#111" opacity="0.6" />}
      {agentId === 'finance' && (
        <>
          <rect x="5" y="6" width="2" height="1" fill="#e5b53b" opacity="0.7" />
          <rect x="9" y="6" width="2" height="1" fill="#e5b53b" opacity="0.7" />
        </>
      )}
    </svg>
  );
}
