import { useCallback, useEffect, useRef, useState } from 'react';
import { QrCode } from 'lucide-react';
import {
  LIKIFY_QUOTAS,
  summarizeDestination,
  type AuthUser,
  type DynamicDestination,
  type DynamicLinkDetailView,
  type DynamicLinkView,
  type LinkSummaryQuota,
} from '../../domain/links';
import { generateQrPngDataUrl, generateQrSvg } from '../../domain/qr';
import {
  deleteDynamicLink,
  fetchAuthMe,
  getDynamicLinkDetail,
  listDynamicLinks,
  logoutSession,
  restoreLinkRevision,
  setLinkPaused,
  updateLinkDestination,
} from '../../infrastructure/apiClient';
import { clearPendingQrDraft } from '../../infrastructure/draftStore';
import { Toast, type ToastMessage } from '../ui/Toast';

type EditDestType = 'url' | 'text' | 'whatsapp';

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
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DynamicLinkView | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const refreshLinks = useCallback(async () => {
    setLoadError('');
    const res = await listDynamicLinks();
    if (!res.ok) {
      setLoadError(res.error);
      return;
    }
    setLinks(res.data.links);
    setQuota(res.data.quota);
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
    const res = await logoutSession();
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    setUser(null);
    setLinks([]);
    setEditing(null);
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
                  <div
                    style={{ width: '100%', height: '100%' }}
                    dangerouslySetInnerHTML={{ __html: editingQrSvg }}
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

  return (
    <main className="dashboard">
      <div className="wrap">
        <div className="page-head">
          <div className="hstack" style={{ justifyContent: 'space-between', width: '100%' }}>
            <div>
              <h1>Meus recursos</h1>
              <p>Conta: {user.email}</p>
            </div>
            <div className="hstack">
              <a className="btn" href="/gerador-qr-code?modo=dinamico">
                Criar QR dinâmico
              </a>
              <button type="button" className="btn light small" onClick={handleLogout}>
                Sair
              </button>
            </div>
          </div>
        </div>

        <div className="kpis">
          <div className="kpi">
            <p>QR dinâmicos</p>
            <strong>
              {quota.used}/{quota.max}
            </strong>
          </div>
          <div className="kpi">
            <p>Cartões digitais</p>
            <strong>0/{LIKIFY_QUOTAS.MAX_CARDS}</strong>
          </div>
          <div className="kpi">
            <p>Páginas de links</p>
            <strong>0/{LIKIFY_QUOTAS.MAX_BIOS}</strong>
          </div>
        </div>

        {loadError && (
          <div className="alert danger" role="alert">
            {loadError}
          </div>
        )}

        <section className="panel">
          <h3>Seus QR Codes dinâmicos e links curtos</h3>
          {links.length === 0 ? (
            <p className="space">
              Nenhum QR Code dinâmico publicado ainda. Crie o primeiro para testar a edição de
              destino sem reimprimir.
            </p>
          ) : (
            links.map((link) => {
              const badge = statusBadge(link.status);
              return (
                <div key={link.id} className="dash-card">
                  <span className="ico compact" aria-hidden="true">
                    <QrCode size={20} />
                  </span>
                  <div>
                    <div className="hstack">
                      <strong>{link.name}</strong>
                      <span className={badge.cls}>{badge.label}</span>
                    </div>
                    <p className="note break">{link.canonicalUrl}</p>
                    <p className="note break">
                      Destino: {summarizeDestination(link.destination)} · Acessos agregados:{' '}
                      {link.totalHits}
                    </p>
                  </div>
                  <div className="hstack">
                    <button
                      type="button"
                      className="btn light small"
                      onClick={() => openEditor(link)}
                    >
                      Editar
                    </button>
                    {link.status !== 'suspended' && (
                      <button
                        type="button"
                        className="btn light small"
                        onClick={() => handleTogglePause(link)}
                      >
                        {link.status === 'paused' ? 'Reativar' : 'Pausar'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn light small"
                      onClick={() => handleDownloadQr(link, 'png')}
                    >
                      PNG
                    </button>
                    <button
                      type="button"
                      className="btn ghost small"
                      style={{ color: 'var(--error)' }}
                      onClick={() => setConfirmDelete(link)}
                    >
                      Excluir
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>

        <section className="panel space">
          <h3>Estatísticas</h3>
          <p className="space">
            Os números acima refletem acessos agregados filtrados contra bots, HEAD e
            pré-carregamento de mensageiros. Não representam pessoas únicas nem garantem leitura
            física do QR impresso.
          </p>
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

      <Toast message={toast} onDismiss={dismissToast} />
    </main>
  );
}
