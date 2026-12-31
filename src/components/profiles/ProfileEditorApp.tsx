import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CreditCard,
  FileImage,
  Link2,
  MessageCircle,
  QrCode,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { LIKIFY_QUOTAS, type AuthUser } from '../../domain/links';
import { MEDIA_LIMITS, type MediaKind } from '../../domain/media';
import {
  buildCustomFieldHref,
  COVER_PRESETS,
  getCoverPreset,
  validateProfileData,
  type CustomFieldType,
  type ProfileData,
  type ProfileKind,
  type ProfileLayout,
  type ProfileTheme,
  type ProfileView,
} from '../../domain/profiles';
import { generateQrSvg } from '../../domain/qr';
import {
  createProfile,
  fetchAuthMe,
  listProfiles,
  updateProfile,
  uploadProfileMedia,
} from '../../infrastructure/apiClient';
import {
  clearProfileDraft,
  loadProfileDraft,
  saveProfileDraft,
} from '../../infrastructure/profileDraftStore';
import { Toast, type ToastMessage } from '../ui/Toast';

const EMPTY_PROFILE: ProfileData = {
  name: '',
  job: '',
  company: '',
  desc: '',
  phone: '',
  email: '',
  site: '',
  theme: 'light',
  layout: 'classic',
  photoAssetId: null,
  coverAssetId: null,
  coverPreset: null,
  links: [],
  fields: [],
};

const THEMES: readonly {
  readonly id: ProfileTheme;
  readonly label: string;
  readonly swatch: string;
}[] = [
  { id: 'light', label: 'Claro', swatch: '#f4f2ff' },
  { id: 'dark', label: 'Carvão', swatch: '#171b2f' },
  { id: 'mint', label: 'Menta', swatch: '#dff5e9' },
  { id: 'violet', label: 'Violeta', swatch: '#dedbff' },
];

const CARD_LAYOUTS: readonly { readonly id: ProfileLayout; readonly label: string }[] = [
  { id: 'classic', label: 'Com capa' },
  { id: 'card3d', label: 'Cartão 3D (com QR)' },
  { id: 'minimal', label: 'Minimalista' },
];
const BIO_LAYOUTS: readonly { readonly id: ProfileLayout; readonly label: string }[] = [
  { id: 'classic', label: 'Com capa' },
  { id: 'minimal', label: 'Minimalista' },
];

const FIELD_TYPES: readonly { readonly id: CustomFieldType; readonly label: string }[] = [
  { id: 'text', label: 'Texto' },
  { id: 'url', label: 'Link' },
  { id: 'phone', label: 'Telefone' },
  { id: 'email', label: 'E-mail' },
];

async function resizeToWebpBlob(file: File, kind: MediaKind): Promise<Blob> {
  const maxW = kind === 'avatar' ? MEDIA_LIMITS.AVATAR_MAX_WIDTH : MEDIA_LIMITS.COVER_MAX_WIDTH;
  const maxH = kind === 'avatar' ? MEDIA_LIMITS.AVATAR_MAX_HEIGHT : MEDIA_LIMITS.COVER_MAX_HEIGHT;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();
    if (
      img.naturalWidth > MEDIA_LIMITS.MAX_SOURCE_DIMENSION ||
      img.naturalHeight > MEDIA_LIMITS.MAX_SOURCE_DIMENSION
    ) {
      throw new Error('Resolução muito alta. Envie uma imagem de até 4096×4096 px.');
    }
    const ratio = Math.max(maxW / img.naturalWidth, maxH / img.naturalHeight);
    const scale = Math.min(1, 1 / ratio);
    const cw = Math.max(1, Math.round(maxW * scale));
    const ch = Math.max(1, Math.round(maxH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Não foi possível processar a imagem.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    const drawRatio = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
    const dw = img.naturalWidth * drawRatio;
    const dh = img.naturalHeight * drawRatio;
    ctx.drawImage(img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);

    for (const quality of [0.82, 0.68, 0.54, 0.42]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', quality),
      );
      if (blob && blob.size <= MEDIA_LIMITS.MAX_DERIVED_BYTES) {
        return blob;
      }
    }
    throw new Error('Não foi possível reduzir a imagem para até 180 KiB.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface ProfileEditorAppProps {
  readonly kind: ProfileKind;
}

export function ProfileEditorApp({ kind }: ProfileEditorAppProps) {
  const isCard = kind === 'card';
  const [profile, setProfile] = useState<ProfileData>(EMPTY_PROFILE);
  const [existing, setExisting] = useState<ProfileView | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ssoConfigured, setSsoConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<MediaKind | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>('');
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string>('');
  const [pendingLocalDraft, setPendingLocalDraft] = useState<ProfileData | null>(null);
  const [previewFlipped, setPreviewFlipped] = useState(false);
  const [previewQrSvg, setPreviewQrSvg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let active = true;
    const draft = loadProfileDraft(kind);
    if (draft) {
      setProfile(draft);
    }
    (async () => {
      const me = await fetchAuthMe();
      if (!active) return;
      setSsoConfigured(me.ssoConfigured);
      if (me.authenticated && me.user) {
        setUser(me.user);
        const res = await listProfiles();
        if (!active || !res.ok) return;
        const found = res.data.profiles.find((p) => p.kind === kind);
        if (found) {
          setExisting(found);
          setProfile(found.data);
          if (draft && JSON.stringify(draft) !== JSON.stringify(found.data)) {
            setPendingLocalDraft(draft);
          }
          if (found.data.photoAssetId) setPhotoPreviewUrl(`/m/${found.data.photoAssetId}`);
          if (found.data.coverAssetId) setCoverPreviewUrl(`/m/${found.data.coverAssetId}`);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [kind]);

  useEffect(() => {
    let active = true;
    const qrTarget =
      existing?.canonicalUrl || 'https://likify.satortenet.com/cartao-de-visita-digital';
    if (!isCard)
      return () => {
        active = false;
      };
    generateQrSvg(qrTarget, { color: '#141b2d', ecLevel: 'M', ariaLabel: 'Prévia do QR Code' })
      .then((svg) => {
        if (active) setPreviewQrSvg(svg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [existing?.canonicalUrl, isCard]);

  const updateField = <K extends keyof ProfileData>(key: K, value: ProfileData[K]) => {
    setProfile((prev) => ({ ...prev, [key]: value }));
    if (errorMsg) setErrorMsg('');
  };

  const handleImagePick = async (e: ChangeEvent<HTMLInputElement>, mediaKind: MediaKind) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showToast('Selecione apenas JPG, PNG ou WebP.', 'error');
      return;
    }
    if (file.size > MEDIA_LIMITS.MAX_RAW_UPLOAD_BYTES) {
      showToast('Selecione uma imagem de até 8 MB.', 'error');
      return;
    }

    if (!user) {
      showToast('Entre na sua conta Satortenet para enviar imagens ao servidor.', 'error');
      return;
    }

    setUploadingKind(mediaKind);
    try {
      const webpBlob = await resizeToWebpBlob(file, mediaKind);
      const uploaded = await uploadProfileMedia(mediaKind, webpBlob);
      if (!uploaded.ok) {
        showToast(uploaded.error, 'error');
        return;
      }
      if (mediaKind === 'avatar') {
        updateField('photoAssetId', uploaded.data.asset.id);
        setPhotoPreviewUrl(uploaded.data.asset.url);
      } else {
        setProfile((prev) => ({
          ...prev,
          coverAssetId: uploaded.data.asset.id,
          coverPreset: null,
        }));
        setCoverPreviewUrl(uploaded.data.asset.url);
      }
      showToast(
        `${mediaKind === 'avatar' ? 'Foto' : 'Capa'} enviada · ${Math.ceil(uploaded.data.asset.bytesSize / 1024)} KiB`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Não foi possível preparar a imagem.',
        'error',
      );
    } finally {
      setUploadingKind(null);
    }
  };

  const addLink = () => {
    if (profile.links.length >= LIKIFY_QUOTAS.MAX_LINKS_PER_PROFILE) {
      showToast(`Limite de ${LIKIFY_QUOTAS.MAX_LINKS_PER_PROFILE} links atingido.`, 'error');
      return;
    }
    updateField('links', [...profile.links, { label: '', url: '' }]);
  };

  const moveLink = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= profile.links.length) return;
    const next = [...profile.links];
    const current = next[index];
    const swap = next[target];
    if (!current || !swap) return;
    next[index] = swap;
    next[target] = current;
    updateField('links', next);
  };

  const removeLink = (index: number) => {
    updateField(
      'links',
      profile.links.filter((_, idx) => idx !== index),
    );
    showToast('Link removido.');
  };

  const addCustomField = () => {
    if (profile.fields.length >= LIKIFY_QUOTAS.MAX_CUSTOM_FIELDS) {
      showToast(`Limite de ${LIKIFY_QUOTAS.MAX_CUSTOM_FIELDS} campos atingido.`, 'error');
      return;
    }
    updateField('fields', [...profile.fields, { label: '', type: 'text', value: '' }]);
  };

  const moveCustomField = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= profile.fields.length) return;
    const next = [...profile.fields];
    const current = next[index];
    const swap = next[target];
    if (!current || !swap) return;
    next[index] = swap;
    next[target] = current;
    updateField('fields', next);
  };

  const removeCustomField = (index: number) => {
    updateField(
      'fields',
      profile.fields.filter((_, idx) => idx !== index),
    );
    showToast('Campo removido.');
  };

  const handleSave = async () => {
    const check = validateProfileData(kind, profile);
    if (!check.ok) {
      setErrorMsg(check.error);
      showToast(check.error, 'error');
      return;
    }

    if (!user) {
      saveProfileDraft(kind, check.data);
      const returnPath = isCard ? '/cartao-de-visita-digital' : '/link-na-bio';
      window.location.href = `/api/v1/auth/sso/login?returnTo=${encodeURIComponent(returnPath)}`;
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const res = existing
        ? await updateProfile(existing.id, existing.version, check.data)
        : await createProfile(kind, check.data);

      if (!res.ok) {
        setErrorMsg(res.error);
        showToast(res.error, 'error');
        return;
      }
      clearProfileDraft(kind);
      setExisting(res.data.profile);
      setProfile(res.data.profile.data);
      showToast(
        isCard ? 'Cartão digital salvo e publicado.' : 'Página de links salva e publicada.',
      );
    } finally {
      setSaving(false);
    }
  };

  const visibleLinks = profile.links.filter((l) => l.label.trim() && l.url.trim());
  const visibleFields = profile.fields.filter((f) => f.label.trim() && f.value.trim());

  return (
    <>
      <div className="mobile-preview-jump">
        <button
          type="button"
          className="btn light small"
          onClick={() =>
            document.getElementById('live-preview-shell')?.scrollIntoView({ behavior: 'smooth' })
          }
        >
          Visualizar {isCard ? 'cartão' : 'página'}
        </button>
      </div>

      <div className="work profile-work">
        <section
          className="panel editor-panel"
          aria-label={isCard ? 'Editor do cartão' : 'Editor da página'}
        >
          <div className="editor-section">
            {pendingLocalDraft && (
              <div className="alert warning" role="status" style={{ marginBottom: 16 }}>
                <p style={{ margin: '0 0 10px' }}>
                  <strong>Você tem alterações locais não publicadas.</strong> O rascunho salvo neste
                  navegador é diferente da versão publicada.
                </p>
                <div className="hstack">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setProfile(pendingLocalDraft);
                      setPhotoPreviewUrl(
                        pendingLocalDraft.photoAssetId
                          ? `/m/${pendingLocalDraft.photoAssetId}`
                          : '',
                      );
                      setCoverPreviewUrl(
                        pendingLocalDraft.coverAssetId
                          ? `/m/${pendingLocalDraft.coverAssetId}`
                          : '',
                      );
                      setPendingLocalDraft(null);
                      showToast('Rascunho local restaurado.');
                    }}
                  >
                    Restaurar rascunho
                  </button>
                  <button
                    type="button"
                    className="btn light small"
                    onClick={() => {
                      clearProfileDraft(kind);
                      setPendingLocalDraft(null);
                      showToast('Rascunho local descartado.');
                    }}
                  >
                    Descartar
                  </button>
                </div>
              </div>
            )}
            <h3>Identidade</h3>
            <p className="section-description">
              Uma foto e uma apresentação facilitam o reconhecimento.
            </p>

            <div className="upload-row">
              <div className="upload-thumb photo">
                {photoPreviewUrl ? (
                  <img src={photoPreviewUrl} alt="Prévia da foto de perfil" />
                ) : (
                  <CreditCard size={22} aria-hidden="true" />
                )}
              </div>
              <div className="upload-text">
                <strong>Foto de perfil</strong>
                <small>JPG, PNG ou WebP · derivada até 512×512 px / 180 KiB</small>
              </div>
              <div>
                <label className="btn light small upload-button">
                  {uploadingKind === 'avatar'
                    ? 'Enviando…'
                    : photoPreviewUrl
                      ? 'Trocar'
                      : 'Carregar'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label="Foto de perfil"
                    disabled={uploadingKind !== null}
                    onChange={(e) => handleImagePick(e, 'avatar')}
                  />
                </label>
                {photoPreviewUrl && (
                  <button
                    type="button"
                    className="remove-photo"
                    onClick={() => {
                      updateField('photoAssetId', null);
                      setPhotoPreviewUrl('');
                      showToast('Foto removida.');
                    }}
                  >
                    Remover
                  </button>
                )}
              </div>
            </div>

            <div className="upload-row">
              <div className="upload-thumb cover">
                {coverPreviewUrl ? (
                  <img src={coverPreviewUrl} alt="Prévia da imagem de capa" />
                ) : (
                  <FileImage size={22} aria-hidden="true" />
                )}
              </div>
              <div className="upload-text">
                <strong>Imagem de capa</strong>
                <small>Formato horizontal · até 960×400 px / 180 KiB</small>
              </div>
              <div>
                <label className="btn light small upload-button">
                  {uploadingKind === 'cover'
                    ? 'Enviando…'
                    : coverPreviewUrl
                      ? 'Trocar'
                      : 'Carregar'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label="Imagem de capa"
                    disabled={uploadingKind !== null}
                    onChange={(e) => handleImagePick(e, 'cover')}
                  />
                </label>
                {coverPreviewUrl && (
                  <button
                    type="button"
                    className="remove-photo"
                    onClick={() => {
                      updateField('coverAssetId', null);
                      setCoverPreviewUrl('');
                      showToast('Capa removida.');
                    }}
                  >
                    Remover
                  </button>
                )}
              </div>
            </div>

            <label htmlFor="profile-name">{isCard ? 'Nome completo' : 'Nome da página'}</label>
            <input
              id="profile-name"
              type="text"
              maxLength={80}
              value={profile.name}
              placeholder={isCard ? 'Ex.: Marina Costa' : 'Ex.: Studio Mar'}
              onChange={(e) => updateField('name', e.target.value)}
            />

            {isCard && (
              <div className="two-col">
                <div>
                  <label htmlFor="profile-job">Profissão ou cargo</label>
                  <input
                    id="profile-job"
                    type="text"
                    maxLength={80}
                    value={profile.job}
                    placeholder="Ex.: Fotógrafa"
                    onChange={(e) => updateField('job', e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="profile-company">Empresa</label>
                  <input
                    id="profile-company"
                    type="text"
                    maxLength={80}
                    value={profile.company}
                    placeholder="Ex.: Studio Mar"
                    onChange={(e) => updateField('company', e.target.value)}
                  />
                </div>
              </div>
            )}

            <label htmlFor="profile-desc">Apresentação</label>
            <textarea
              id="profile-desc"
              maxLength={500}
              value={profile.desc}
              placeholder="Uma breve descrição do seu trabalho"
              onChange={(e) => updateField('desc', e.target.value)}
            />
          </div>

          {isCard && (
            <div className="editor-section">
              <h3>Contato</h3>
              <label htmlFor="profile-phone">WhatsApp (com DDI e DDD)</label>
              <input
                id="profile-phone"
                type="tel"
                value={profile.phone}
                placeholder="5547999990000"
                onChange={(e) => updateField('phone', e.target.value)}
              />
              <label htmlFor="profile-email">E-mail</label>
              <input
                id="profile-email"
                type="email"
                value={profile.email}
                placeholder="contato@exemplo.com.br"
                onChange={(e) => updateField('email', e.target.value)}
              />
              <label htmlFor="profile-site">Site</label>
              <input
                id="profile-site"
                type="url"
                value={profile.site}
                placeholder="https://exemplo.com.br"
                onChange={(e) => updateField('site', e.target.value)}
              />
            </div>
          )}

          <div className="editor-section">
            <h3>Links</h3>
            <p className="section-description">
              Redes sociais, catálogo, portfólio e outros endereços (até{' '}
              {LIKIFY_QUOTAS.MAX_LINKS_PER_PROFILE}).
            </p>
            {profile.links.map((link, index) => (
              <div key={index} className="field-card">
                <div className="field-card-head">
                  <strong>Link {index + 1}</strong>
                  <div className="field-controls">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Subir link ${index + 1}`}
                      disabled={index === 0}
                      onClick={() => moveLink(index, -1)}
                    >
                      <ArrowUp size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Descer link ${index + 1}`}
                      disabled={index === profile.links.length - 1}
                      onClick={() => moveLink(index, 1)}
                    >
                      <ArrowDown size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Remover link ${index + 1}`}
                      onClick={() => removeLink(index)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="two-col">
                  <div>
                    <label htmlFor={`link-label-${index}`}>Título</label>
                    <input
                      id={`link-label-${index}`}
                      type="text"
                      maxLength={80}
                      value={link.label}
                      placeholder="Instagram"
                      onChange={(e) => {
                        const next = [...profile.links];
                        next[index] = { ...link, label: e.target.value };
                        updateField('links', next);
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`link-url-${index}`}>URL</label>
                    <input
                      id={`link-url-${index}`}
                      type="url"
                      value={link.url}
                      placeholder="https://..."
                      onChange={(e) => {
                        const next = [...profile.links];
                        next[index] = { ...link, url: e.target.value };
                        updateField('links', next);
                      }}
                    />
                  </div>
                </div>
              </div>
            ))}
            <button type="button" className="btn light add-row" onClick={addLink}>
              Adicionar link
            </button>
          </div>

          <div className="editor-section">
            <h3>Campos personalizados</h3>
            <p className="section-description">
              Adicione informações do seu negócio: horário, endereço, registro profissional ou Pix
              (até {LIKIFY_QUOTAS.MAX_CUSTOM_FIELDS}).
            </p>
            {profile.fields.map((field, index) => (
              <div key={index} className="field-card">
                <div className="field-card-head">
                  <strong>Campo {index + 1}</strong>
                  <div className="field-controls">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Subir campo ${index + 1}`}
                      disabled={index === 0}
                      onClick={() => moveCustomField(index, -1)}
                    >
                      <ArrowUp size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Descer campo ${index + 1}`}
                      disabled={index === profile.fields.length - 1}
                      onClick={() => moveCustomField(index, 1)}
                    >
                      <ArrowDown size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Remover campo ${index + 1}`}
                      onClick={() => removeCustomField(index)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="two-col">
                  <div>
                    <label htmlFor={`custom-label-${index}`}>Nome do campo</label>
                    <input
                      id={`custom-label-${index}`}
                      type="text"
                      maxLength={80}
                      value={field.label}
                      placeholder="Ex.: Horário de atendimento"
                      onChange={(e) => {
                        const next = [...profile.fields];
                        next[index] = { ...field, label: e.target.value };
                        updateField('fields', next);
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`custom-type-${index}`}>Formato</label>
                    <select
                      id={`custom-type-${index}`}
                      value={field.type}
                      onChange={(e) => {
                        const next = [...profile.fields];
                        next[index] = { ...field, type: e.target.value as CustomFieldType };
                        updateField('fields', next);
                      }}
                    >
                      {FIELD_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label htmlFor={`custom-value-${index}`}>Conteúdo</label>
                <input
                  id={`custom-value-${index}`}
                  type="text"
                  maxLength={500}
                  value={field.value}
                  placeholder="Digite a informação"
                  onChange={(e) => {
                    const next = [...profile.fields];
                    next[index] = { ...field, value: e.target.value };
                    updateField('fields', next);
                  }}
                />
              </div>
            ))}
            <button type="button" className="btn light add-row" onClick={addCustomField}>
              Adicionar campo
            </button>
          </div>

          <div className="editor-section">
            <h3>Estilo</h3>
            <label id="theme-group-label">Paleta</label>
            <div className="theme-options" role="group" aria-labelledby="theme-group-label">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`theme-opt${profile.theme === t.id ? ' selected' : ''}`}
                  aria-pressed={profile.theme === t.id}
                  onClick={() => updateField('theme', t.id)}
                >
                  <span style={{ backgroundColor: t.swatch }} aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>

            <label id="layout-group-label">Layout</label>
            <div className="switches" role="group" aria-labelledby="layout-group-label">
              {(isCard ? CARD_LAYOUTS : BIO_LAYOUTS).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={`chip${profile.layout === l.id ? ' active' : ''}`}
                  aria-pressed={profile.layout === l.id}
                  onClick={() => {
                    updateField('layout', l.id);
                    if (l.id !== 'card3d') setPreviewFlipped(false);
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>

            {profile.layout !== 'minimal' && (
              <>
                <label id="cover-gallery-label" style={{ marginTop: 14 }}>
                  Biblioteca gratuita de capas e texturas 3D
                </label>
                <p className="note" style={{ marginTop: 2 }}>
                  Escolha um fundo pronto gratuito (R$ 0, instantâneo e funciona offline) ou envie
                  sua própria imagem acima.
                </p>
                <div
                  className="cover-gallery-grid"
                  role="group"
                  aria-labelledby="cover-gallery-label"
                >
                  {COVER_PRESETS.map((preset) => {
                    const selected = !coverPreviewUrl && profile.coverPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`cover-preset-btn${selected ? ' selected' : ''}`}
                        aria-pressed={selected}
                        onClick={() => {
                          setCoverPreviewUrl('');
                          setProfile((prev) => ({
                            ...prev,
                            coverAssetId: null,
                            coverPreset: selected ? null : preset.id,
                          }));
                        }}
                      >
                        <span
                          className="cover-preset-swatch"
                          style={{ background: preset.cssBackground, backgroundSize: 'cover' }}
                          aria-hidden="true"
                        />
                        <span className="cover-preset-label">{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {errorMsg && (
            <p className="error-msg" role="alert">
              {errorMsg}
            </p>
          )}

          {existing && (
            <div className="preview-link space">
              <strong>Endereço curto publicado:</strong> {existing.canonicalUrl}{' '}
              {isCard && (
                <a href="/carteira" style={{ fontWeight: 600, marginLeft: 8 }}>
                  Abrir na Carteira
                </a>
              )}
            </div>
          )}

          <p className="note space">
            Os dados publicados ficam acessíveis por qualquer pessoa com o link. Contatos já salvos
            na agenda de terceiros não sincronizam automaticamente.
            {!user &&
              !ssoConfigured &&
              ' (Neste ambiente local, a conta Satortenet não está vinculada.)'}
          </p>

          <div className="btnrow">
            <a className="btn light" href={existing ? '/painel' : '/'}>
              Voltar
            </a>
            <button type="button" className="btn" disabled={saving} onClick={handleSave}>
              {saving
                ? 'Salvando…'
                : user
                  ? isCard
                    ? 'Salvar cartão'
                    : 'Salvar página'
                  : 'Entrar e publicar'}
            </button>
          </div>
        </section>

        <aside id="live-preview-shell" className="preview-shell right" aria-label="Prévia ao vivo">
          <div className="preview-top">
            <span className="preview-dot" aria-hidden="true" />
            <span>Prévia ao vivo</span>
            <span className="preview-device">Mobile</span>
          </div>

          <div
            className={`phone ${profile.theme}${profile.layout === 'minimal' ? ' minimal' : ''}`}
          >
            <div className="phone-screen">
              <div className="phone-status" aria-hidden="true">
                <b>9:41</b>
                <span>•••</span>
              </div>
              <div
                className="profile-cover"
                style={
                  profile.layout !== 'minimal'
                    ? coverPreviewUrl
                      ? { backgroundImage: `url(${coverPreviewUrl})` }
                      : getCoverPreset(profile.coverPreset)
                        ? {
                            background: getCoverPreset(profile.coverPreset)?.cssBackground,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }
                        : undefined
                    : undefined
                }
              />
              {isCard && profile.layout === 'card3d' && previewFlipped ? (
                <div className="profile-content" style={{ paddingTop: 18, paddingBottom: 22 }}>
                  <span className="wordmark" style={{ fontSize: 16 }}>
                    likify<span>.</span>
                  </span>
                  <h3 style={{ marginTop: 4 }}>{profile.name || 'Seu nome'}</h3>
                  {previewQrSvg && (
                    <div className="wallet-qr-large" style={{ margin: '10px auto' }}>
                      <img
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewQrSvg)}`}
                        alt="Prévia do QR Code no verso do cartão 3D"
                        width={160}
                        height={160}
                      />
                    </div>
                  )}
                  <p className="note" style={{ marginBottom: 10 }}>
                    {existing
                      ? existing.canonicalUrl.replace(/^https?:\/\//i, '')
                      : 'likify.satortenet.com/c/seuID'}
                  </p>
                  <button
                    type="button"
                    className="btn light small"
                    onClick={() => setPreviewFlipped(false)}
                  >
                    <RotateCw size={14} aria-hidden="true" />
                    Ver frente
                  </button>
                </div>
              ) : (
                <div className="profile-content">
                  <div className="avatar">
                    {photoPreviewUrl ? (
                      <img src={photoPreviewUrl} alt="Foto do perfil" />
                    ) : (
                      (profile.name || 'V').slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <h3>{profile.name || (isCard ? 'Seu nome' : 'Sua página')}</h3>
                  {isCard && (profile.job || profile.company) && (
                    <p className="profile-job">
                      {[profile.job, profile.company].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <p className="profile-desc">{profile.desc || 'Sua apresentação aparece aqui.'}</p>

                  {isCard && profile.layout === 'card3d' && (
                    <button
                      type="button"
                      className="wallet-mini-qr"
                      style={{ marginBottom: 10 }}
                      onClick={() => setPreviewFlipped(true)}
                    >
                      {previewQrSvg ? (
                        <img
                          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewQrSvg)}`}
                          alt="Mini QR Code"
                          width={36}
                          height={36}
                        />
                      ) : (
                        <QrCode size={22} aria-hidden="true" />
                      )}
                      <span>
                        <strong>Mostrar QR (virar 3D)</strong>
                        <small>Toque para ver o verso</small>
                      </span>
                    </button>
                  )}

                  <div className="phone-actions">
                    {isCard && profile.phone.trim() && (
                      <span className="phonebtn">
                        <MessageCircle size={16} aria-hidden="true" />
                        WhatsApp
                      </span>
                    )}
                    {isCard && (
                      <span className={`phonebtn${profile.phone.trim() ? ' secondary' : ''}`}>
                        <CreditCard size={16} aria-hidden="true" />
                        Salvar contato
                      </span>
                    )}
                    {isCard && profile.email.trim() && (
                      <span className="phonebtn secondary">E-mail</span>
                    )}
                    {isCard && profile.site.trim() && (
                      <span className="phonebtn secondary">Site</span>
                    )}
                    {visibleLinks.map((l, idx) => (
                      <span key={idx} className="phonebtn secondary">
                        <Link2 size={15} aria-hidden="true" />
                        <span>{l.label}</span>
                      </span>
                    ))}
                  </div>

                  {visibleFields.length > 0 && (
                    <div className="public-fields">
                      {visibleFields.map((f, idx) => (
                        <div key={idx}>
                          <small>{f.label}</small>
                          {buildCustomFieldHref(f) ? (
                            <span className="field-link-preview">{f.value}</span>
                          ) : (
                            <strong>{f.value}</strong>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="profile-footer">likify.</div>
                </div>
              )}
            </div>
          </div>

          <p className="preview-caption">As alterações aparecem aqui instantaneamente.</p>
          <div className="mobile-preview-jump" style={{ justifyContent: 'center', marginTop: 14 }}>
            <button
              type="button"
              className="btn light small"
              onClick={() =>
                document.querySelector('.editor-panel')?.scrollIntoView({ behavior: 'smooth' })
              }
            >
              Voltar à edição
            </button>
          </div>
        </aside>
      </div>

      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}
