import { useCallback, useRef, useState } from 'react';
import { buildWhatsAppLink, WHATSAPP_MAX_MESSAGE_LENGTH } from '../../domain/qr';
import { Toast, type ToastMessage } from '../ui/Toast';

export function WhatsAppGenerator() {
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [resultUrl, setResultUrl] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const handleGenerate = () => {
    const built = buildWhatsAppLink(phone, message);
    if (!built.ok) {
      setError(built.error);
      setResultUrl('');
      showToast(built.error, 'error');
      document.getElementById('wa-phone')?.focus();
      return;
    }
    setError('');
    setResultUrl(built.url);
    showToast('Link do WhatsApp gerado.');
  };

  const handleCopy = async () => {
    if (!resultUrl) return;
    if (!navigator.clipboard) {
      showToast('Selecione e copie o endereço exibido.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(resultUrl);
      showToast('Link copiado para a área de transferência.');
    } catch {
      showToast('Não foi possível copiar automaticamente. Selecione o link.', 'error');
    }
  };

  const qrHref = resultUrl
    ? `/gerador-qr-code?tipo=url&url=${encodeURIComponent(resultUrl)}`
    : '/gerador-qr-code';

  return (
    <>
      <div className="work">
        <section className="panel" aria-label="Configuração do link do WhatsApp">
          <label htmlFor="wa-phone">Número com código do país e DDD</label>
          <input
            id="wa-phone"
            type="tel"
            inputMode="tel"
            value={phone}
            placeholder="5547999990000"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'wa-error' : 'wa-hint'}
            onChange={(e) => {
              setPhone(e.target.value);
              if (error) setError('');
            }}
          />
          <div className="field-hint" id="wa-hint">
            <span>Ex.: 55 (Brasil) + DDD + número</span>
          </div>

          <label htmlFor="wa-message">Mensagem opcional</label>
          <textarea
            id="wa-message"
            value={message}
            maxLength={WHATSAPP_MAX_MESSAGE_LENGTH}
            placeholder="Olá! Gostaria de solicitar um orçamento."
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="field-hint">
            <span>Acentos e emojis são codificados automaticamente.</span>
            <span>
              {message.length}/{WHATSAPP_MAX_MESSAGE_LENGTH}
            </span>
          </div>

          {error && (
            <p className="error-msg" id="wa-error" role="alert">
              {error}
            </p>
          )}

          <button type="button" className="btn space" onClick={handleGenerate}>
            Gerar link
          </button>
        </section>

        <aside className="panel right" aria-label="Resultado do link">
          <h3>Seu link</h3>
          {resultUrl ? (
            <>
              <div className="preview-link space">{resultUrl}</div>
              <div className="hstack space">
                <button type="button" className="btn" onClick={handleCopy}>
                  Copiar link
                </button>
                <a className="btn light" href={resultUrl} target="_blank" rel="noopener noreferrer">
                  Testar
                </a>
              </div>
              <div className="space">
                <a className="btn ghost small" href={qrHref}>
                  Gerar QR Code deste link
                </a>
              </div>
            </>
          ) : (
            <p className="space">Preencha seu número para gerar o endereço.</p>
          )}
          <p className="note space">
            A mensagem é pré-preenchida localmente neste navegador. O visitante sempre decide se
            deseja enviá-la.
          </p>
        </aside>
      </div>

      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}
