'use client';

import { useState } from 'react';
import { confirmGuardianAction } from '@/server/public/soci-actions';

export function ConfirmButton({ token }: { token: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  if (state === 'done') return <p role="status" style={{ marginTop: 12, fontWeight: 700 }}>Grazie, domanda confermata. Vi abbiamo scritto come versare la quota.</p>;
  return (
    <div style={{ marginTop: 16 }}>
      <button
        type="button"
        className="vbtn vbtn-gold"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy');
          const res = await confirmGuardianAction(token);
          if (!res.ok) {
            setState('idle');
            return setError(res.error);
          }
          setState('done');
        }}
      >
        {state === 'busy' ? 'Conferma…' : 'Confermo la domanda'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
