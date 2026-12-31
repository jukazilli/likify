import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  QrCode,
  RotateCw,
  Search,
  Smartphone,
  Trash2,
  Wallet,
} from 'lucide-react';
import { generateProfileVCard, getCoverPreset } from '../../domain/profiles';
import { generateQrSvg } from '../../domain/qr';
import { fetchAuthMe, listProfiles } from '../../infrastructure/apiClient';
import {
  cacheOwnWalletCard,
  clearCachedOwnWalletCard,
  loadCachedOwnWalletCard,
  loadSavedWalletCards,
  removeSavedWalletCard,
  type CachedOwnCard,
  type SavedWalletCard,
} from '../../infrastructure/walletStore';
import { Toast, type ToastMessage } from '../ui/Toast';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export function WalletApp() {
  const [tab, setTab] = useState<'mine' | 'saved'>('mine');
  const [myCard, setMyCard] = useState<CachedOwnCard | null>(null);
  const [myCardQrSvg, setMyCardQrSvg] = useState('');
  const [flipped, setFlipped] = useState(false);
  const [savedCards, setSavedCards] = useState<SavedWalletCard[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [activeQrCard, setActiveQrCard] = useState<{
    name: string;
    url: string;
    svg: string;
  } | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandalone(standalone);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  useEffect(() => {
    let active = true;
    const cached = loadCachedOwnWalletCard();
    if (cached) setMyCard(cached);
    setSavedCards(loadSavedWalletCards());

    (async () => {
      try {
        const me = await fetchAuthMe();
        if (!active) return;
        setIsAuthenticated(me.authenticated);
        if (me.authenticated) {
          const res = await listProfiles();
          if (!active) return;
          if (res.ok) {
            const card = res.data.profiles.find((p) => p.kind === 'card' && p.status !== 'deleted');
            if (card) {
              setMyCard(cacheOwnWalletCard(card));
            } else {
              clearCachedOwnWalletCard();
              setMyCard(null);
            }
          }
        }
      } catch {
        // Offline fallback: keeps cached own card and saved cards visible
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!myCard) {
      setMyCardQrSvg('');
      return () => {
        active = false;
      };
    }
    generateQrSvg(myCard.canonicalUrl, {
      color: '#141b2d',
      ecLevel: 'M',
      ariaLabel: `QR Code do cartão de ${myCard.name}`,
    })
      .then((svg) => {
        if (active) setMyCardQrSvg(svg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [myCard]);

  const filteredSaved = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return savedCards;
    return savedCards.filter((c) =>
      `${c.name} ${c.job} ${c.company} ${c.email}`.toLowerCase().includes(q),
    );
  }, [query, savedCards]);

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === 'accepted') {
      showToast('Likify adicionado à sua tela inicial.');
      setInstallPrompt(null);
    }
  };

  const handleCopy = async (url: string) => {
    if (!navigator.clipboard) {
      showToast('Copie o link exibido na tela.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link curto copiado.');
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const handleDownloadVCard = (card: {
    name: string;
    job: string;
    company: string;
    phone: string;
    email: string;
    site?: string;
    desc?: string;
    theme: CachedOwnCard['theme'];
    layout: CachedOwnCard['layout'];
    links?: CachedOwnCard['links'];
    fields?: CachedOwnCard['fields'];
  }) => {
    const vcf = generateProfileVCard({
      name: card.name,
      job: card.job,
      company: card.company,
      desc: card.desc ?? '',
      phone: card.phone,
      email: card.email,
      site: card.site ?? '',
      theme: card.theme,
      layout: card.layout,
      photoAssetId: null,
      coverAssetId: null,
      coverPreset: null,
      links: [...(card.links ?? [])],
      fields: [...(card.fields ?? [])],
    });
    const blob = new Blob([vcf], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${card.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'contato'}.vcf`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Contato .vcf baixado.');
  };

  const openSavedQr = async (card: SavedWalletCard) => {
    try {
      const svg = await generateQrSvg(card.url, {
        color: '#141b2d',
        ecLevel: 'M',
        ariaLabel: `QR Code de ${card.name}`,
      });
      setActiveQrCard({ name: card.name, url: card.url, svg });
    } catch {
      showToast('Não foi possível gerar o QR Code.', 'error');
    }
  };

  const coverBg = getCoverPreset(myCard?.coverPreset)?.cssBackground;

  return (
    <>
      {!isStandalone && (
        <div className="wallet-pwa-banner">
          <div className="wallet-pwa-text">
            <Smartphone size={20} aria-hidden="true" />
            <div>
              <strong>Acesse sua carteira em 1 toque</strong>
              <p>Instale o Likify na tela inicial do Android ou iPhone (funciona offline).</p>
            </div>
          </div>
          <div className="wallet-pwa-actions">
            {installPrompt ? (
              <button type="button" className="btn small" onClick={handleInstallClick}>
                Instalar app
              </button>
            ) : (
              <a className="btn light small" href="/instalar">
                Como instalar
              </a>
            )}
          </div>
        </div>
      )}

      <div className="wallet-tabs" role="tablist" aria-label="Seções da carteira">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mine'}
          className={`chip${tab === 'mine' ? ' active' : ''}`}
          onClick={() => setTab('mine')}
        >
          Meu cartão
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'saved'}
          className={`chip${tab === 'saved' ? ' active' : ''}`}
          onClick={() => setTab('saved')}
        >
          Cartões salvos ({savedCards.length})
        </button>
      </div>

      {tab === 'mine' && (
        <section className="wallet-mine" aria-label="Meu cartão digital">
          {loading && !myCard ? (
            <div className="panel" style={{ textAlign: 'center' }}>
              <p className="muted">Carregando sua carteira…</p>
            </div>
          ) : myCard ? (
            <div className="wallet-card-stage">
              <div className="w3d-scene">
                <div className={`w3d-flipper${flipped ? ' is-flipped' : ''}`}>
                  <article className={`w3d-face w3d-front ${myCard.theme}`}>
                    <div
                      className="w3d-cover"
                      style={
                        myCard.coverAssetId
                          ? {
                              backgroundImage: `url('/m/${myCard.coverAssetId}')`,
                              backgroundSize: 'cover',
                              backgroundPosition: 'center',
                            }
                          : coverBg
                            ? { background: coverBg }
                            : undefined
                      }
                    />
                    <div className="w3d-body">
                      <div className="avatar">
                        {myCard.photoAssetId ? (
                          <img
                            src={`/m/${myCard.photoAssetId}`}
                            alt={myCard.name}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        ) : (
                          myCard.name.slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <h2>{myCard.name}</h2>
                      {(myCard.job || myCard.company) && (
                        <p className="profile-job">
                          {[myCard.job, myCard.company].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      {myCard.desc && <p className="profile-desc">{myCard.desc}</p>}
                      <button
                        type="button"
                        className="wallet-mini-qr"
                        onClick={() => setFlipped(true)}
                        aria-label="Virar cartão para mostrar QR Code grande"
                      >
                        {myCardQrSvg ? (
                          <img
                            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(myCardQrSvg)}`}
                            alt="Mini QR Code"
                            width={48}
                            height={48}
                          />
                        ) : (
                          <QrCode size={28} aria-hidden="true" />
                        )}
                        <span>
                          <strong>Mostrar QR para escanear</strong>
                          <small>{myCard.canonicalUrl.replace(/^https?:\/\//i, '')}</small>
                        </span>
                      </button>
                    </div>
                  </article>

                  <article className={`w3d-face w3d-back ${myCard.theme}`}>
                    <span className="wordmark" style={{ fontSize: 18 }}>
                      likify<span>.</span>
                    </span>
                    <h3 style={{ margin: '4px 0 8px' }}>{myCard.name}</h3>
                    {myCardQrSvg && (
                      <div className="wallet-qr-large">
                        <img
                          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(myCardQrSvg)}`}
                          alt={`QR Code de ${myCard.name}`}
                          width={196}
                          height={196}
                        />
                      </div>
                    )}
                    <p className="note break" style={{ marginTop: 10 }}>
                      {myCard.canonicalUrl.replace(/^https?:\/\//i, '')}
                    </p>
                    <button
                      type="button"
                      className="btn light small"
                      style={{ marginTop: 10 }}
                      onClick={() => setFlipped(false)}
                    >
                      <RotateCw size={14} aria-hidden="true" />
                      Voltar à frente
                    </button>
                  </article>
                </div>
              </div>

              <div className="wallet-quick-actions">
                <button type="button" className="btn" onClick={() => setFlipped((f) => !f)}>
                  <QrCode size={16} aria-hidden="true" />
                  {flipped ? 'Ver frente do cartão' : 'Mostrar QR (virar 3D)'}
                </button>
                <button
                  type="button"
                  className="btn light"
                  onClick={() => handleCopy(myCard.canonicalUrl)}
                >
                  <Copy size={16} aria-hidden="true" />
                  Copiar link curto
                </button>
                <button
                  type="button"
                  className="btn light"
                  onClick={() => handleDownloadVCard(myCard)}
                >
                  <Download size={16} aria-hidden="true" />
                  Baixar contato (.vcf)
                </button>
                <a className="btn ghost" href="/cartao-de-visita-digital">
                  Editar cartão
                </a>
              </div>
              <p className="note" style={{ textAlign: 'center', marginTop: 8 }}>
                Cópia salva neste dispositivo para abrir e mostrar seu QR Code mesmo sem internet.
              </p>
            </div>
          ) : (
            <div className="panel" style={{ textAlign: 'center', padding: '32px 22px' }}>
              <Wallet size={32} aria-hidden="true" style={{ color: 'var(--violet)' }} />
              <h2 style={{ marginTop: 10 }}>Seu cartão na palma da mão</h2>
              <p className="muted" style={{ maxWidth: 460, margin: '8px auto 18px' }}>
                {isAuthenticated
                  ? 'Você ainda não publicou seu cartão digital. Crie em minutos com QR Code 3D.'
                  : 'Entre na sua conta Satortenet gratuita para carregar seu cartão 3D aqui e exibir o QR Code offline.'}
              </p>
              <div className="hstack" style={{ justifyContent: 'center' }}>
                {isAuthenticated ? (
                  <a className="btn" href="/cartao-de-visita-digital">
                    Criar meu cartão 3D
                  </a>
                ) : (
                  <>
                    <a className="btn" href="/entrar?returnTo=/carteira">
                      Entrar na minha conta
                    </a>
                    <a className="btn light" href="/cartao-de-visita-digital">
                      Testar editor grátis
                    </a>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'saved' && (
        <section aria-label="Cartões salvos de outras pessoas">
          <div className="wallet-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Buscar por nome, cargo ou empresa…"
              aria-label="Buscar cartões salvos"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {filteredSaved.length === 0 ? (
            <div className="panel" style={{ textAlign: 'center', padding: '30px 20px' }}>
              <CreditCard size={28} aria-hidden="true" style={{ color: 'var(--muted)' }} />
              <p className="muted" style={{ marginTop: 8 }}>
                {savedCards.length === 0
                  ? 'Nenhum cartão salvo ainda. Quando alguém mostrar um cartão Likify, toque em "Salvar na minha carteira".'
                  : 'Nenhum cartão corresponde à busca.'}
              </p>
            </div>
          ) : (
            <div className="wallet-saved-grid">
              {filteredSaved.map((card) => (
                <article key={card.publicId} className="panel wallet-saved-item">
                  <div className="wallet-saved-head">
                    <div className="wallet-saved-avatar">{card.name.slice(0, 1).toUpperCase()}</div>
                    <div style={{ minWidth: 0 }}>
                      <h3 style={{ margin: 0, fontSize: 16 }}>{card.name}</h3>
                      {(card.job || card.company) && (
                        <p className="note" style={{ margin: 0 }}>
                          {[card.job, card.company].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                  <p className="note break" style={{ margin: '10px 0' }}>
                    {card.url.replace(/^https?:\/\//i, '')}
                  </p>
                  <div className="wallet-saved-actions">
                    <a className="btn small" href={card.url}>
                      <ExternalLink size={14} aria-hidden="true" />
                      Abrir
                    </a>
                    <button
                      type="button"
                      className="btn light small"
                      onClick={() => openSavedQr(card)}
                    >
                      <QrCode size={14} aria-hidden="true" />
                      QR
                    </button>
                    <button
                      type="button"
                      className="btn light small"
                      onClick={() => handleDownloadVCard(card)}
                    >
                      <Download size={14} aria-hidden="true" />
                      .vcf
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Remover cartão de ${card.name}`}
                      onClick={() => {
                        setSavedCards(removeSavedWalletCard(card.publicId));
                        showToast('Cartão removido da carteira.');
                      }}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {activeQrCard && (
        <div
          className="wallet-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`QR Code de ${activeQrCard.name}`}
          onClick={() => setActiveQrCard(null)}
        >
          <div className="wallet-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{activeQrCard.name}</h3>
            <div className="wallet-qr-large">
              <img
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(activeQrCard.svg)}`}
                alt={`QR Code de ${activeQrCard.name}`}
                width={210}
                height={210}
              />
            </div>
            <p className="note break" style={{ marginTop: 10 }}>
              {activeQrCard.url.replace(/^https?:\/\//i, '')}
            </p>
            <div className="hstack" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button
                type="button"
                className="btn small"
                onClick={() => handleCopy(activeQrCard.url)}
              >
                Copiar link
              </button>
              <button
                type="button"
                className="btn light small"
                onClick={() => setActiveQrCard(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}
