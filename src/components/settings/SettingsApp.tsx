import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Flag,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
} from 'lucide-react';
import type { AuthUser } from '../../domain/links';
import { fetchAuthMe } from '../../infrastructure/apiClient';
import { loadCachedOwnWalletCard, loadSavedWalletCards } from '../../infrastructure/walletStore';
import { Toast, type ToastMessage } from '../ui/Toast';

export function SettingsApp() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLocalCache, setHasLocalCache] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let active = true;
    setHasLocalCache(Boolean(loadCachedOwnWalletCard()) || loadSavedWalletCards().length > 0);
    (async () => {
      const me = await fetchAuthMe();
      if (!active) return;
      if (me.authenticated && me.user) {
        setUser(me.user);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleClearWalletCache = () => {
    try {
      window.localStorage.removeItem('likify_wallet_saved_v1');
      window.localStorage.removeItem('likify_wallet_my_card_v1');
      setHasLocalCache(false);
      showToast('Cache local da carteira limpo.');
    } catch {
      showToast('Não foi possível limpar o cache local.', 'error');
    }
  };

  return (
    <div className="settings-wrap">
      <a className="btn ghost small settings-back" href="/painel">
        <ArrowLeft size={16} aria-hidden="true" />
        Perfil
      </a>

      <section className="panel settings-group" aria-label="Conta e aplicativo">
        <h2 className="settings-group-title">Conta</h2>
        {user ? (
          <a
            className="settings-row"
            href="https://account.satortenet.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="settings-ico" aria-hidden="true">
              <User size={18} />
            </span>
            <span className="settings-copy">
              <strong>Minha conta Satortenet</strong>
              <small>{user.email}</small>
            </span>
            <ExternalLink size={16} className="settings-chevron" aria-hidden="true" />
          </a>
        ) : (
          <a className="settings-row" href="/entrar?returnTo=/painel">
            <span className="settings-ico" aria-hidden="true">
              <User size={18} />
            </span>
            <span className="settings-copy">
              <strong>{loading ? 'Verificando conta…' : 'Entrar ou criar conta gratuita'}</strong>
              <small>Gerencie seus QR dinâmicos e seu cartão 3D.</small>
            </span>
            <ChevronRight size={18} className="settings-chevron" aria-hidden="true" />
          </a>
        )}

        <a className="settings-row" href="/instalar">
          <span className="settings-ico" aria-hidden="true">
            <Smartphone size={18} />
          </span>
          <span className="settings-copy">
            <strong>Instalar aplicativo</strong>
            <small>Passo a passo para Android e iPhone.</small>
          </span>
          <ChevronRight size={18} className="settings-chevron" aria-hidden="true" />
        </a>
      </section>

      <section className="panel settings-group" aria-label="Documentos legais">
        <h2 className="settings-group-title">Documentos e privacidade</h2>

        <a className="settings-row" href="/privacidade">
          <span className="settings-ico" aria-hidden="true">
            <ShieldCheck size={18} />
          </span>
          <span className="settings-copy">
            <strong>Política de privacidade</strong>
            <small>Como tratamos seus dados e direitos LGPD.</small>
          </span>
          <ChevronRight size={18} className="settings-chevron" aria-hidden="true" />
        </a>

        <a className="settings-row" href="/termos">
          <span className="settings-ico" aria-hidden="true">
            <FileText size={18} />
          </span>
          <span className="settings-copy">
            <strong>Termos de uso</strong>
            <small>Regras de utilização, limites e responsabilidades.</small>
          </span>
          <ChevronRight size={18} className="settings-chevron" aria-hidden="true" />
        </a>

        <a className="settings-row" href="/denunciar">
          <span className="settings-ico" aria-hidden="true">
            <Flag size={18} />
          </span>
          <span className="settings-copy">
            <strong>Denunciar abuso</strong>
            <small>Informe QR Codes ou páginas suspeitas.</small>
          </span>
          <ChevronRight size={18} className="settings-chevron" aria-hidden="true" />
        </a>
      </section>

      {hasLocalCache && (
        <section className="panel settings-group" aria-label="Dados locais">
          <h2 className="settings-group-title">Armazenamento neste aparelho</h2>
          <button
            type="button"
            className="settings-row settings-btn"
            onClick={handleClearWalletCache}
          >
            <span className="settings-ico danger" aria-hidden="true">
              <Trash2 size={18} />
            </span>
            <span className="settings-copy">
              <strong>Limpar cópia offline da carteira</strong>
              <small>Remove os cartões salvos apenas neste navegador.</small>
            </span>
          </button>
        </section>
      )}

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}
