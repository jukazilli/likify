import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  LogOut,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  QrCode,
  Settings,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  LIKIFY_QUOTAS,
  summarizeDestination,
  type AuthUser,
  type DynamicDestination,
  type DynamicLinkDetailView,
  type DynamicLinkView,
  type LinkSummaryQuota,
} from '../../domain/links';
import type { ProfileView } from '../../domain/profiles';
import { generateQrPngDataUrl, generateQrSvg } from '../../domain/qr';
import {
  deleteDynamicLink,
  deleteProfile,
  fetchAuthMe,
  getDynamicLinkDetail,
  listDynamicLinks,
  listProfiles,
  logoutSession,
  restoreLinkRevision,
  setLinkPaused,
  setProfilePaused,
  updateLinkDestination,
} from '../../infrastructure/apiClient';
import { clearPendingQrDraft } from '../../infrastructure/draftStore';
import { clearProfileDraft } from '../../infrastructure/profileDraftStore';
import { clearCachedOwnWalletCard } from '../../infrastructure/walletStore';
import { Toast, type ToastMessage } from '../ui/Toast';

type EditDestType = 'url' | 'text' | 'whatsapp' | 'card' | 'bio';
type DashboardFilter = 'all' | 'qr' | 'card' | 'bio';

function downloadData(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function statusBadge(status: DynamicLinkView['status']): { label: string; cls: string } {
  switch (status) {
    case 'active':
      return { label: 'Ativo', cls: 'badge' };
    case 'paused':
      return { label: 'Pausado', cls: 'badge paused' };
    case 'suspended':
      return { label: 'Suspenso', cls: 'badge danger' };
    default:
      return { label: 'Excluído', cls: 'badge paused' };
  }
}

export function DashboardApp() {
  const [loading, setLoading] = useState(true);
  const [ssoConfigured, setSsoConfigured] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [links, setLinks] = useState<DynamicLinkView[]>([]);
  const [profiles, setProfiles] = useState<ProfileView[]>([]);
  const [filter, setFilter] = useState<DashboardFilter>('all');
  const [quota, setQuota] = useState<LinkSummaryQuota>({
    used: 0,
    max: LIKIFY_QUOTAS.MAX_DYNAMIC_LINKS,
  });
  const [loadError, setLoadError] = useState('');

  // Editor state
  const [editing, setEditing] = useState<DynamicLinkDetailView | null>(null);
  const [editingQrSvg, setEditingQrSvg] = useState('');
  const [editType, setEditType] = useState<EditDestType>('url');
  const [editUrl, setEditUrl] = useState('');
  const [editText, setEditText] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editMessage, setEditMessage] = useState('');
  const [editProfileId, setEditProfileId] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DynamicLinkView | null>(null);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState<ProfileView | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  useEffect(() => {
    if (!openMenuId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuId(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || !target.closest('.dash-menu-wrap')) {
        setOpenMenuId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openMenuId]);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const refreshLinks = useCallback(async () => {
    setLoadError('');
    const [linksRes, profilesRes] = await Promise.all([listDynamicLinks(), listProfiles()]);
    if (!linksRes.ok) {
      setLoadError(linksRes.error);
      return;
    }
    setLinks(linksRes.data.links);
    setQuota(linksRes.data.quota);
    if (profilesRes.ok) {
      setProfiles(profilesRes.data.profiles);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const me = await fetchAuthMe();
      if (!active) return;
      setSsoConfigured(me.ssoConfigured);
      if (me.authenticated && me.user) {
        setUser(me.user);
        await refreshLinks();
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshLinks]);

  const openEditor = async (link: DynamicLinkView) => {
    const res = await getDynamicLinkDetail(link.id);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    const detail = res.data;
    setEditing(detail);
    const dest = detail.link.destination;
    if (dest.type === 'url') {
      setEditType('url');
      setEditUrl(dest.url);
      setEditText('');
      setEditPhone('');
      setEditMessage('');
    } else if (dest.type === 'text') {
      setEditType('text');
      setEditText(dest.text);
      setEditUrl('');
      setEditPhone('');
      setEditMessage('');
    } else if (dest.type === 'whatsapp') {
      setEditType('whatsapp');
      setEditPhone(dest.phone);
      setEditMessage(dest.message);
      setEditUrl('');
      setEditText('');
    } else if (dest.type === 'card' || dest.type === 'bio') {
      setEditType(dest.type);
      setEditProfileId(dest.profileId);
      setEditUrl('');
      setEditText('');
      setEditPhone('');
      setEditMessage('');
    }
    const svg = await generateQrSvg(detail.link.canonicalUrl, {
      color: detail.link.qrColor,
      ecLevel: 'M',
      ariaLabel: `QR Code permanente de ${detail.link.name}`,
    }).catch(() => '');
    setEditingQrSvg(svg);
  };

  const handleSaveDestination = async () => {
    if (!editing) return;
    let destination: DynamicDestination;
    if (editType === 'url') {
      destination = { type: 'url', url: editUrl };
    } else if (editType === 'text') {
      destination = { type: 'text', text: editText };
    } else if (editType === 'card' || editType === 'bio') {
      const targetProfile = profiles.find((p) => p.kind === editType);
      const idToUse = editProfileId || targetProfile?.id || '';
      destination = { type: editType, profileId: idToUse };
    } else {
      destination = { type: 'whatsapp', phone: editPhone, message: editMessage, url: '' };
    }

    setSaving(true);
    try {
      const res = await updateLinkDestination({
        linkId: editing.link.id,
        expectedVersion: editing.link.version,
        destination,
        idempotencyKey: crypto.randomUUID(),
      });
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      await refreshLinks();
      await openEditor(res.data.link);
      showToast('Destino atualizado com sucesso. A imagem do QR continua igual.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (revisionId: string) => {
    if (!editing) return;
    setSaving(true);
    try {
      const res = await restoreLinkRevision({
        linkId: editing.link.id,
        revisionId,
        expectedVersion: editing.link.version,
      });
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      await refreshLinks();
      await openEditor(res.data.link);
      showToast('Revisão restaurada como nova versão publicada.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePause = async (link: DynamicLinkView) => {
    const pause = link.status === 'active';
    const res = await setLinkPaused(link.id, pause);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    await refreshLinks();
    showToast(pause ? 'Recurso pausado.' : 'Recurso reativado.');
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const res = await deleteDynamicLink(confirmDelete.id);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    setConfirmDelete(null);
    if (editing?.link.id === confirmDelete.id) {
      setEditing(null);
    }
    await refreshLinks();
    showToast('QR Code excluído permanentemente. O endereço nunca será reutilizado.');
  };

  const handleToggleProfilePause = async (profile: ProfileView) => {
    const pause = profile.status === 'active';
    const res = await setProfilePaused(profile.id, pause);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    await refreshLinks();
    showToast(pause ? 'Perfil pausado.' : 'Perfil reativado.');
  };

  const handleConfirmDeleteProfile = async () => {
    if (!confirmDeleteProfile) return;
    const res = await deleteProfile(confirmDeleteProfile.id);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    setConfirmDeleteProfile(null);
    await refreshLinks();
    showToast('Perfil excluído permanentemente. O endereço não será reutilizado.');
  };

  const handleDownloadQr = async (link: DynamicLinkView, format: 'svg' | 'png') => {
    try {
      if (format === 'svg') {
        const svg = await generateQrSvg(link.canonicalUrl, {
          color: link.qrColor,
          ecLevel: 'M',
          ariaLabel: `QR Code de ${link.name}`,
        });
        const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        downloadData(blobUrl, `likify-${link.publicId}.svg`);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      } else {
        const dataUrl = await generateQrPngDataUrl(link.canonicalUrl, {
          color: link.qrColor,
          ecLevel: 'M',
          width: 900,
        });
        downloadData(dataUrl, `likify-${link.publicId}.png`);
      }
      showToast(`QR Code ${format.toUpperCase()} baixado.`);
    } catch {
      showToast('Não foi possível gerar o download do QR Code.', 'error');
    }
  };

  const handleDownloadProfileQr = async (profile: ProfileView) => {
    try {
      const dataUrl = await generateQrPngDataUrl(profile.canonicalUrl, {
        color: '#141b2d',
        ecLevel: 'M',
        width: 900,
      });
      downloadData(dataUrl, `likify-${profile.publicId}.png`);
      showToast('QR Code PNG baixado.');
    } catch {
      showToast('Não foi possível gerar o QR Code.', 'error');
    }
  };

  const handleCopyUrl = async (url: string) => {
    if (!navigator.clipboard) {
      showToast('Selecione e copie o endereço exibido.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Endereço copiado.');
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const handleLogout = async () => {
    clearPendingQrDraft();
    clearCachedOwnWalletCard();
    clearProfileDraft('card');
    clearProfileDraft('bio');
    const res = await logoutSession();
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    setUser(null);
    setLinks([]);
    setProfiles([]);
    setEditing(null);
    setOpenMenuId(null);
    window.dispatchEvent(new CustomEvent('likify:auth-changed'));
    showToast('Sessão encerrada.');
  };

  if (loading) {
    return (
      <main className="dashboard">
        <div className="wrap page-head">
          <p className="muted">Carregando seu painel…</p>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="wrap section" style={{ maxWidth: 680 }}>
        <section className="panel" style={{ textAlign: 'center' }}>
          <div className="eyebrow">Área autenticada</div>
          <h1 style={{ fontSize: 'clamp(28px, 4vw, 38px)' }}>Meus recursos</h1>
          <p className="space">
            Crie sua conta gratuita para salvar, publicar e editar seus QR Codes dinâmicos.
          </p>
          {!ssoConfigured && (
            <div className="alert space">
              A conexão com o serviço central de contas Satortenet ainda não está vinculada neste
              ambiente local. Nenhuma autenticação simulada é exibida.
            </div>
          )}
          <div className="hstack space" style={{ justifyContent: 'center' }}>
            <a className="btn" href="/api/v1/auth/sso/login?returnTo=/painel">
              Entrar com Satortenet
            </a>
            <a className="btn light" href="/gerador-qr-code">
              Usar QR estático sem conta
            </a>
          </div>
          <div style={{ marginTop: 22, textAlign: 'left' }}>
            <a className="settings-row profile-settings-link" href="/configuracoes">
              <span className="settings-ico" aria-hidden="true">
                <Settings size={18} />
              </span>
              <span className="settings-copy">
                <strong>Configurações</strong>
                <small>Conta, privacidade, termos e instalação</small>
              </span>
              <ChevronRight size={18} className="settings-chevron" aria-hidden="true" />
            </a>
          </div>
        </section>
        <Toast message={toast} onDismiss={dismissToast} />
      </main>
    );
  }

  if (editing) {
    const { link, history } = editing;
    return (
      <main className="dashboard">
        <div className="wrap">
          <div className="page-head">
            <button type="button" className="btn ghost small" onClick={() => setEditing(null)}>
              ← Meus recursos
            </button>
            <h1>Editar destino</h1>
            <p>{link.name}</p>
          </div>

          <div className="work">
            <section className="panel">
              <h3>Destino atual</h3>
              <div className="preview-link space">{summarizeDestination(link.destination)}</div>

              <label htmlFor="edit-dest-type">Novo tipo de destino</label>
              <select
                id="edit-dest-type"
                value={editType}
                onChange={(e) => setEditType(e.target.value as EditDestType)}
              >
                <option value="url">Site ou link</option>
                <option value="text">Mensagem de texto</option>
                <option value="whatsapp">WhatsApp</option>
                {profiles.some((p) => p.kind === 'card' && p.status === 'active') && (
                  <option value="card">Meu cartão digital</option>
                )}
                {profiles.some((p) => p.kind === 'bio' && p.status === 'active') && (
                  <option value="bio">Minha página de links</option>
                )}
              </select>

              {editType === 'url' && (
                <>
                  <label htmlFor="edit-dest-url">Novo endereço (https://)</label>
                  <input
                    id="edit-dest-url"
                    type="url"
                    value={editUrl}
                    placeholder="https://exemplo.com.br/novo-cardapio"
                    onChange={(e) => setEditUrl(e.target.value)}
                  />
                </>
              )}

              {editType === 'text' && (
                <>
                  <label htmlFor="edit-dest-text">Nova mensagem</label>
                  <textarea
                    id="edit-dest-text"
                    maxLength={2000}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                  />
                </>
              )}

              {editType === 'whatsapp' && (
                <>
                  <label htmlFor="edit-dest-phone">Número WhatsApp (DDI + DDD)</label>
                  <input
                    id="edit-dest-phone"
                    type="tel"
                    value={editPhone}
                    placeholder="5547999990000"
                    onChange={(e) => setEditPhone(e.target.value)}
                  />
                  <label htmlFor="edit-dest-message">Mensagem opcional</label>
                  <textarea
                    id="edit-dest-message"
                    maxLength={1000}
                    value={editMessage}
                    onChange={(e) => setEditMessage(e.target.value)}
                  />
                </>
              )}

              {(editType === 'card' || editType === 'bio') && (
                <div className="alert space">
                  Este QR Code redirecionará diretamente para o seu{' '}
                  {editType === 'card' ? 'cartão digital' : 'perfil de links'} publicado.
                </div>
              )}

              <div className="alert">
                Você está alterando apenas o destino publicado. A imagem e o endereço permanente
                continuam exatamente iguais. (Versão atual: v{link.version})
              </div>

              <div className="btnrow">
                <button type="button" className="btn light" onClick={() => setEditing(null)}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={saving || link.status === 'suspended'}
                  onClick={handleSaveDestination}
                >
                  {saving ? 'Salvando…' : 'Salvar alterações'}
                </button>
              </div>

              <h3 className="space">Histórico de revisões</h3>
              {history.length === 0 ? (
                <p className="note space">Nenhuma alteração anterior.</p>
              ) : (
                history.map((rev) => (
                  <div
                    key={rev.id}
                    className="dash-card"
                    style={{ gridTemplateColumns: '1fr auto' }}
                  >
                    <div>
                      <strong>Revisão #{rev.revNumber}</strong>
                      <p className="note break">{summarizeDestination(rev.destination)}</p>
                    </div>
                    {rev.id !== link.currentRevisionId ? (
                      <button
                        type="button"
                        className="btn light small"
                        disabled={saving || link.status === 'suspended'}
                        onClick={() => handleRestore(rev.id)}
                      >
                        Restaurar
                      </button>
                    ) : (
                      <span className="badge">Atual</span>
                    )}
                  </div>
                ))
              )}
            </section>

            <aside className="panel right">
              <h3>Mesmo QR Code</h3>
              <div className="qrbox">
                {editingQrSvg ? (
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(editingQrSvg)}`}
                    alt="QR Code dinâmico"
                    style={{ width: '100%', height: '100%', display: 'block' }}
                  />
                ) : (
                  <QrCode size={28} aria-hidden="true" />
                )}
              </div>
              <div className="preview-link">{link.canonicalUrl}</div>
              <div className="hstack space">
                <button
                  type="button"
                  className="btn light small"
                  onClick={() => handleCopyUrl(link.canonicalUrl)}
                >
                  Copiar link
                </button>
                <button
                  type="button"
                  className="btn light small"
                  onClick={() => handleDownloadQr(link, 'png')}
                >
                  Baixar PNG
                </button>
                <button
                  type="button"
                  className="btn light small"
                  onClick={() => handleDownloadQr(link, 'svg')}
                >
                  Baixar SVG
                </button>
              </div>
              <p className="note space">Acessos agregados contabilizados: {link.totalHits}</p>
            </aside>
          </div>
        </div>
        <Toast message={toast} onDismiss={dismissToast} />
      </main>
    );
  }

  const cardCount = profiles.filter((p) => p.kind === 'card').length;
  const bioCount = profiles.filter((p) => p.kind === 'bio').length;
  const totalResources = links.length + profiles.length;
  const totalHits = links.reduce((sum, item) => sum + item.totalHits, 0);
  const accountInitial = (user.email || 'L').slice(0, 1).toUpperCase();
  const qrQuotaPct = Math.min(100, Math.round((quota.used / Math.max(1, quota.max)) * 100));
  const cardQuotaPct = Math.min(
    100,
    Math.round((cardCount / Math.max(1, LIKIFY_QUOTAS.MAX_CARDS)) * 100),
  );
  const bioQuotaPct = Math.min(
    100,
    Math.round((bioCount / Math.max(1, LIKIFY_QUOTAS.MAX_BIOS)) * 100),
  );
  const filteredLinks = filter === 'all' || filter === 'qr' ? links : [];
  const filteredProfiles = profiles.filter((p) => filter === 'all' || filter === p.kind);

  return (
    <main className="dashboard">
      <div className="wrap dash-bento-shell">
        <section className="dash-bento-top" aria-label="Resumo da conta e ações rápidas">
          <div className="dash-bento-card dash-bento-account">
            <div className="dash-account-head">
              <span className="dash-account-avatar" aria-hidden="true">
                {accountInitial}
              </span>
              <div style={{ minWidth: 0 }}>
                <h1>Perfil e recursos</h1>
                <p className="dash-account-email break">{user.email}</p>
              </div>
            </div>
            <div className="dash-account-actions">
              <a className="btn light small" href="/configuracoes">
                <Settings size={15} aria-hidden="true" />
                Configurações
              </a>
              <button type="button" className="btn light small" onClick={handleLogout}>
                <LogOut size={15} aria-hidden="true" />
                Sair
              </button>
            </div>
          </div>

          <div className="dash-bento-card dash-bento-hits">
            <p className="dash-bento-label">Acessos agregados</p>
            <strong className="dash-hits-value">{totalHits}</strong>
            <p className="dash-hits-note">
              Filtrados contra bots, HEAD e pré-carregamento. Não representam pessoas únicas.
            </p>
          </div>

          <div className="dash-bento-card dash-bento-quotas">
            <p className="dash-bento-label">Cotas da conta gratuita</p>
            <div className="quota-list">
              <div className="quota-item">
                <div className="quota-head">
                  <span>QR dinâmicos</span>
                  <strong>
                    {quota.used}/{quota.max}
                  </strong>
                </div>
                <div className="quota-bar" aria-hidden="true">
                  <span className="quota-fill" style={{ width: `${qrQuotaPct}%` }} />
                </div>
              </div>
              <div className="quota-item">
                <div className="quota-head">
                  <span>Cartões digitais</span>
                  <strong>
                    {cardCount}/{LIKIFY_QUOTAS.MAX_CARDS}
                  </strong>
                </div>
                <div className="quota-bar" aria-hidden="true">
                  <span className="quota-fill mint" style={{ width: `${cardQuotaPct}%` }} />
                </div>
              </div>
              <div className="quota-item">
                <div className="quota-head">
                  <span>Páginas de links</span>
                  <strong>
                    {bioCount}/{LIKIFY_QUOTAS.MAX_BIOS}
                  </strong>
                </div>
                <div className="quota-bar" aria-hidden="true">
                  <span className="quota-fill" style={{ width: `${bioQuotaPct}%` }} />
                </div>
              </div>
            </div>
          </div>

          <div className="dash-bento-actions" role="group" aria-label="Ações rápidas">
            <a className="dash-quick-tile dash-quick-primary" href="/gerador-qr-code?modo=dinamico">
              <span className="dash-quick-ico" aria-hidden="true">
                <Plus size={18} />
              </span>
              <span className="dash-quick-copy">
                <strong>Novo QR dinâmico</strong>
                <small>Editável após imprimir</small>
              </span>
            </a>

            <a className="dash-quick-tile dash-quick-mint" href="/cartao-de-visita-digital">
              <span className="dash-quick-ico" aria-hidden="true">
                <CreditCard size={18} />
              </span>
              <span className="dash-quick-copy">
                <strong>Cartão 3D</strong>
                <small>{cardCount >= 1 ? 'Editar cartão' : 'Criar cartão'}</small>
              </span>
            </a>

            <a className="dash-quick-tile" href="/link-na-bio">
              <span className="dash-quick-ico" aria-hidden="true">
                <FileText size={18} />
              </span>
              <span className="dash-quick-copy">
                <strong>Link na bio</strong>
                <small>{bioCount >= 1 ? 'Editar página' : 'Criar página'}</small>
              </span>
            </a>

            <a className="dash-quick-tile" href="/carteira">
              <span className="dash-quick-ico" aria-hidden="true">
                <Wallet size={18} />
              </span>
              <span className="dash-quick-copy">
                <strong>Minha carteira</strong>
                <small>Abrir QR offline</small>
              </span>
            </a>
          </div>
        </section>

        {loadError && (
          <div className="alert danger" role="alert">
            {loadError}
          </div>
        )}

        <section className="panel dash-resources-panel">
          <div className="section-head dash-resources-head">
            <h2>Seus recursos</h2>
            <div
              className="switches"
              style={{ margin: 0 }}
              role="group"
              aria-label="Filtrar recursos"
            >
              {(
                [
                  ['all', `Todos (${totalResources})`],
                  ['qr', `QR e links (${links.length})`],
                  ['card', `Cartões (${cardCount})`],
                  ['bio', `Páginas (${bioCount})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`chip${filter === id ? ' active' : ''}`}
                  aria-pressed={filter === id}
                  onClick={() => {
                    setFilter(id);
                    setOpenMenuId(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredLinks.length === 0 && filteredProfiles.length === 0 ? (
            <p className="space muted">Nenhum recurso publicado nesta categoria ainda.</p>
          ) : (
            <div className="dash-resource-grid">
              {filteredLinks.map((link) => {
                const badge = statusBadge(link.status);
                const menuKey = `link:${link.id}`;
                const isMenuOpen = openMenuId === menuKey;
                return (
                  <article
                    key={link.id}
                    className={`dash-res-card${isMenuOpen ? ' menu-open' : ''}`}
                  >
                    <div className="dash-res-head">
                      <div className="dash-res-identity">
                        <span className="ico compact" aria-hidden="true">
                          <QrCode size={18} />
                        </span>
                        <div className="dash-res-title-wrap">
                          <strong className="dash-res-title">{link.name}</strong>
                          <span className={badge.cls}>{badge.label}</span>
                        </div>
                      </div>
                      <div className="dash-menu-wrap">
                        <button
                          type="button"
                          className="icon-btn dash-menu-btn"
                          aria-label={`Ações de ${link.name}`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          onClick={() => setOpenMenuId((cur) => (cur === menuKey ? null : menuKey))}
                        >
                          <MoreHorizontal size={18} aria-hidden="true" />
                        </button>
                        {isMenuOpen && (
                          <div
                            className="dash-menu-popover"
                            role="menu"
                            aria-label={`Opções de ${link.name}`}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void openEditor(link);
                              }}
                            >
                              <Pencil size={15} aria-hidden="true" />
                              Editar destino
                            </button>
                            <a
                              role="menuitem"
                              className="dash-menu-item"
                              href={link.canonicalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setOpenMenuId(null)}
                            >
                              <ExternalLink size={15} aria-hidden="true" />
                              Abrir link
                            </a>
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleCopyUrl(link.canonicalUrl);
                              }}
                            >
                              <Copy size={15} aria-hidden="true" />
                              Copiar link
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleDownloadQr(link, 'png');
                              }}
                            >
                              <Download size={15} aria-hidden="true" />
                              Baixar PNG
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleDownloadQr(link, 'svg');
                              }}
                            >
                              <Download size={15} aria-hidden="true" />
                              Baixar SVG
                            </button>
                            {link.status !== 'suspended' && (
                              <button
                                type="button"
                                role="menuitem"
                                className="dash-menu-item"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  void handleTogglePause(link);
                                }}
                              >
                                {link.status === 'paused' ? (
                                  <Play size={15} aria-hidden="true" />
                                ) : (
                                  <Pause size={15} aria-hidden="true" />
                                )}
                                {link.status === 'paused' ? 'Reativar' : 'Pausar'}
                              </button>
                            )}
                            <hr className="dash-menu-sep" />
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item danger"
                              onClick={() => {
                                setOpenMenuId(null);
                                setConfirmDelete(link);
                              }}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                              Excluir
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <a
                      className="dash-res-url break"
                      href={link.canonicalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {link.canonicalUrl.replace(/^https?:\/\//i, '')}
                    </a>

                    <div className="dash-res-meta">
                      <span className="break">
                        Destino: {summarizeDestination(link.destination)}
                      </span>
                      <strong className="dash-res-stat">{link.totalHits} acessos</strong>
                    </div>
                  </article>
                );
              })}

              {filteredProfiles.map((p) => {
                const badge = statusBadge(p.status);
                const editHref = p.kind === 'card' ? '/cartao-de-visita-digital' : '/link-na-bio';
                const menuKey = `profile:${p.id}`;
                const isMenuOpen = openMenuId === menuKey;
                return (
                  <article key={p.id} className={`dash-res-card${isMenuOpen ? ' menu-open' : ''}`}>
                    <div className="dash-res-head">
                      <div className="dash-res-identity">
                        <span
                          className={`ico compact${p.kind === 'card' ? ' mint' : ''}`}
                          aria-hidden="true"
                        >
                          {p.kind === 'card' ? <CreditCard size={18} /> : <FileText size={18} />}
                        </span>
                        <div className="dash-res-title-wrap">
                          <strong className="dash-res-title">{p.data.name}</strong>
                          <span className={badge.cls}>{badge.label}</span>
                        </div>
                      </div>
                      <div className="dash-menu-wrap">
                        <button
                          type="button"
                          className="icon-btn dash-menu-btn"
                          aria-label={`Ações de ${p.data.name}`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          onClick={() => setOpenMenuId((cur) => (cur === menuKey ? null : menuKey))}
                        >
                          <MoreHorizontal size={18} aria-hidden="true" />
                        </button>
                        {isMenuOpen && (
                          <div
                            className="dash-menu-popover"
                            role="menu"
                            aria-label={`Opções de ${p.data.name}`}
                          >
                            <a
                              role="menuitem"
                              className="dash-menu-item"
                              href={editHref}
                              onClick={() => setOpenMenuId(null)}
                            >
                              <Pencil size={15} aria-hidden="true" />
                              Editar
                            </a>
                            <a
                              role="menuitem"
                              className="dash-menu-item"
                              href={p.canonicalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setOpenMenuId(null)}
                            >
                              <ExternalLink size={15} aria-hidden="true" />
                              Abrir página
                            </a>
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleCopyUrl(p.canonicalUrl);
                              }}
                            >
                              <Copy size={15} aria-hidden="true" />
                              Copiar link
                            </button>
                            {p.kind === 'card' && (
                              <a
                                role="menuitem"
                                className="dash-menu-item"
                                href="/carteira"
                                onClick={() => setOpenMenuId(null)}
                              >
                                <Wallet size={15} aria-hidden="true" />
                                Abrir na carteira
                              </a>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleDownloadProfileQr(p);
                              }}
                            >
                              <Download size={15} aria-hidden="true" />
                              Baixar QR (PNG)
                            </button>
                            {p.status !== 'suspended' && (
                              <button
                                type="button"
                                role="menuitem"
                                className="dash-menu-item"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  void handleToggleProfilePause(p);
                                }}
                              >
                                {p.status === 'paused' ? (
                                  <Play size={15} aria-hidden="true" />
                                ) : (
                                  <Pause size={15} aria-hidden="true" />
                                )}
                                {p.status === 'paused' ? 'Reativar' : 'Pausar'}
                              </button>
                            )}
                            <hr className="dash-menu-sep" />
                            <button
                              type="button"
                              role="menuitem"
                              className="dash-menu-item danger"
                              onClick={() => {
                                setOpenMenuId(null);
                                setConfirmDeleteProfile(p);
                              }}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                              Excluir
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <a
                      className="dash-res-url break"
                      href={p.canonicalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {p.canonicalUrl.replace(/^https?:\/\//i, '')}
                    </a>

                    <div className="dash-res-meta">
                      <span>{p.kind === 'card' ? 'Cartão digital' : 'Página de links'}</span>
                      <strong className="dash-res-stat">v{p.version}</strong>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {confirmDelete && (
        <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="del-title">
          <section className="panel">
            <h3 id="del-title">Excluir QR Code permanentemente?</h3>
            <p className="space">
              O endereço <code>{confirmDelete.canonicalUrl}</code> deixará de redirecionar (HTTP
              410) e <strong>nunca poderá ser reutilizado</strong> por outra conta. Esta ação é
              irreversível.
            </p>
            <div className="btnrow">
              <button type="button" className="btn light" onClick={() => setConfirmDelete(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn"
                style={{ backgroundColor: 'var(--error)' }}
                onClick={handleConfirmDelete}
              >
                Excluir definitivamente
              </button>
            </div>
          </section>
        </div>
      )}

      {confirmDeleteProfile && (
        <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="del-prof-title">
          <section className="panel">
            <h3 id="del-prof-title">Excluir perfil permanentemente?</h3>
            <p className="space">
              O endereço <code>{confirmDeleteProfile.canonicalUrl}</code> deixará de abrir (HTTP
              410) e as imagens vinculadas serão removidas. Esta ação é irreversível.
            </p>
            <div className="btnrow">
              <button
                type="button"
                className="btn light"
                onClick={() => setConfirmDeleteProfile(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn"
                style={{ backgroundColor: 'var(--error)' }}
                onClick={handleConfirmDeleteProfile}
              >
                Excluir definitivamente
              </button>
            </div>
          </section>
        </div>
      )}

      <Toast message={toast} onDismiss={dismissToast} />
    </main>
  );
}
