import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import type { ModerationReason } from '../../domain/profiles';
import { submitModerationReport } from '../../infrastructure/apiClient';
import { Toast, type ToastMessage } from '../ui/Toast';

const REASONS: readonly { readonly id: ModerationReason; readonly label: string }[] = [
  { id: 'phishing', label: 'Phishing ou golpe financeiro' },
  { id: 'impersonation', label: 'Falsidade ideológica ou se passar por outra marca' },
  { id: 'spam', label: 'Spam ou conteúdo enganoso' },
  { id: 'illegal', label: 'Conteúdo ilegal' },
  { id: 'other', label: 'Outro motivo' },
];

export function ReportForm() {
  const [publicId, setPublicId] = useState('');
  const [reason, setReason] = useState<ModerationReason>('phishing');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [doneMessage, setDoneMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    const idParam = new URLSearchParams(window.location.search).get('id');
    if (idParam && /^[A-Za-z0-9_-]{4,64}$/.test(idParam)) {
      setPublicId(idParam);
    }
  }, []);

  const handleSubmit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await submitModerationReport({ publicId, reason, details });
      if (!res.ok) {
        setErrorMsg(res.error);
        showToast(res.error, 'error');
        return;
      }
      setDoneMessage(res.data.message);
      setDetails('');
      showToast('Denúncia enviada para análise.');
    } finally {
      setSubmitting(false);
    }
  };

  if (doneMessage) {
    return (
      <>
        <section className="panel" style={{ maxWidth: 620 }}>
          <h2>Denúncia registrada</h2>
          <p className="space">{doneMessage}</p>
          <a className="btn light space" href="/">
            Voltar ao início
          </a>
        </section>
        <Toast message={toast} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      <form className="panel" style={{ maxWidth: 620 }} onSubmit={handleSubmit}>
        <label htmlFor="report-id">Link ou código do Likify</label>
        <input
          id="report-id"
          type="text"
          required
          value={publicId}
          placeholder="Ex.: https://likify.satortenet.com/q/..."
          onChange={(e) => setPublicId(e.target.value)}
        />

        <label htmlFor="report-reason">Motivo da denúncia</label>
        <select
          id="report-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value as ModerationReason)}
        >
          {REASONS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>

        <label htmlFor="report-details">Detalhes adicionais (opcional)</label>
        <textarea
          id="report-details"
          maxLength={1000}
          value={details}
          placeholder="Descreva o problema encontrado. Não informe seus dados pessoais."
          onChange={(e) => setDetails(e.target.value)}
        />

        {errorMsg && (
          <p className="error-msg" role="alert">
            {errorMsg}
          </p>
        )}

        <button type="submit" className="btn space" disabled={submitting}>
          {submitting ? 'Enviando…' : 'Enviar denúncia'}
        </button>
      </form>
      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}
