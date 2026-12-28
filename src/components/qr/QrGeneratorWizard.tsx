import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Lock, QrCode } from 'lucide-react';
import {
  validateDynamicDestination,
  validateLinkName,
  type AuthUser,
  type DynamicDestination,
  type DynamicLinkView,
} from '../../domain/links';
import {
  buildQrPayload,
  generateQrPngDataUrl,
  generateQrSvg,
  measureUtf8Bytes,
  QR_COLORS,
  QR_EXPORT_SIZES,
  QR_MAX_UTF8_BYTES_ECC_M,
  type QrColorHex,
  type QrExportSize,
  type QrPayloadInput,
  type QrStaticType,
  type WifiEncryption,
} from '../../domain/qr';
import { createDynamicLink, fetchAuthMe } from '../../infrastructure/apiClient';
import {
  clearPendingQrDraft,
  loadPendingQrDraft,
  savePendingQrDraft,
  type PendingDynamicType,
} from '../../infrastructure/draftStore';
import { Toast, type ToastMessage } from '../ui/Toast';

type QrMode = 'static' | 'dynamic';

const STEP_LABELS = ['Tipo', 'Conteúdo', 'Visual', 'Concluir'] as const;

const STATIC_TYPE_OPTIONS: readonly {
  readonly id: QrStaticType;
  readonly label: string;
  readonly description: string;
}[] = [
  { id: 'url', label: 'Site ou link', description: 'Um endereço da web' },
  { id: 'text', label: 'Mensagem de texto', description: 'Mostre um comunicado' },
  { id: 'whatsapp', label: 'WhatsApp', description: 'Abra uma conversa' },
  { id: 'email', label: 'E-mail', description: 'Abra o app de e-mail' },
  { id: 'wifi', label: 'Wi-Fi', description: 'Compartilhe a rede' },
  { id: 'vcard', label: 'Contato (vCard)', description: 'Salve dados na agenda' },
];

const DYNAMIC_TYPE_OPTIONS = STATIC_TYPE_OPTIONS.slice(0, 3);

interface FormState {
  name: string;
  url: string;
  text: string;
  phone: string;
  message: string;
  email: string;
  subject: string;
  body: string;
  ssid: string;
  password: string;
  encryption: WifiEncryption;
  hidden: boolean;
  fullName: string;
  organization: string;
  title: string;
  vcardPhone: string;
  vcardEmail: string;
  website: string;
  note: string;
}

const INITIAL_FORM: FormState = {
  name: '',
  url: '',
  text: '',
  phone: '',
  message: '',
  email: '',
  subject: '',
  body: '',
  ssid: '',
  password: '',
  encryption: 'WPA',
  hidden: false,
  fullName: '',
  organization: '',
  title: '',
  vcardPhone: '',
  vcardEmail: '',
  website: '',
  note: '',
};

function toPayloadInput(type: QrStaticType, form: FormState): QrPayloadInput {
  switch (type) {
    case 'url':
      return { type: 'url', url: form.url };
    case 'text':
      return { type: 'text', text: form.text };
    case 'whatsapp':
      return { type: 'whatsapp', phone: form.phone, message: form.message };
    case 'email':
      return { type: 'email', email: form.email, subject: form.subject, body: form.body };
    case 'wifi':
      return {
        type: 'wifi',
        ssid: form.ssid,
        password: form.password,
        encryption: form.encryption,
        hidden: form.hidden,
      };
    case 'vcard':
      return {
        type: 'vcard',
        fullName: form.fullName,
        organization: form.organization,
        title: form.title,
        phone: form.vcardPhone,
        email: form.vcardEmail,
        website: form.website,
        note: form.note,
      };
  }
}

function triggerDownload(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export interface QrGeneratorWizardProps {
  readonly initialMode?: QrMode;
  readonly initialUrl?: string;
  readonly initialType?: QrStaticType;
}

export function QrGeneratorWizard({
  initialMode = 'static',
  initialUrl = '',
  initialType = 'url',
}: QrGeneratorWizardProps) {
  const [mode, setMode] = useState<QrMode>(initialMode);
  const [step, setStep] = useState<number>(initialUrl ? 1 : 0);
  const [qrType, setQrType] = useState<QrStaticType>(initialType);
  const [form, setForm] = useState<FormState>(() => ({ ...INITIAL_FORM, url: initialUrl }));
  const [color, setColor] = useState<QrColorHex>('#141b2d');
  const [exportSize, setExportSize] = useState<QrExportSize>(900);
  const [fieldError, setFieldError] = useState<string>('');
  const [invalidFieldId, setInvalidFieldId] = useState<string | null>(null);
  const [previewSvg, setPreviewSvg] = useState<string>('');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ssoConfigured, setSsoConfigured] = useState<boolean>(false);
  const [publishedLink, setPublishedLink] = useState<DynamicLinkView | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramMode = params.get('modo');
    const paramType = params.get('tipo');
    const paramUrl = params.get('url');
    const shouldResume = params.get('retomar') === '1';

    if (paramMode === 'dinamico') {
      setMode('dynamic');
    }
    if (paramType && STATIC_TYPE_OPTIONS.some((item) => item.id === paramType)) {
      setQrType(paramType as QrStaticType);
    }
    if (paramUrl && paramUrl.length <= 2048) {
      setForm((prev) => ({ ...prev, url: paramUrl }));
      setQrType('url');
      setStep(1);
    }
    if (shouldResume) {
      const draft = loadPendingQrDraft();
      if (draft) {
        setMode('dynamic');
        setQrType(draft.destType);
        setColor(draft.qrColor);
        setForm((prev) => ({
          ...prev,
          name: draft.name,
          url: draft.url,
          text: draft.text,
          phone: draft.phone,
          message: draft.message,
        }));
        setStep(2);
      }
    }

    fetchAuthMe().then((me) => {
      setSsoConfigured(me.ssoConfigured);
      setUser(me.authenticated && me.user ? me.user : null);
    });
  }, []);

  const builtPayload = useMemo(() => {
    if (mode !== 'static') return null;
    return buildQrPayload(toPayloadInput(qrType, form));
  }, [mode, qrType, form]);

  const previewTarget =
    mode === 'dynamic'
      ? (publishedLink?.canonicalUrl ?? '')
      : builtPayload?.ok
        ? builtPayload.payload
        : '';

  const byteLength =
    mode === 'static' && builtPayload?.ok
      ? builtPayload.byteLength
      : measureUtf8Bytes(previewTarget);

  useEffect(() => {
    let cancelled = false;
    if (!previewTarget) {
      setPreviewSvg('');
      return undefined;
    }

    generateQrSvg(previewTarget, {
      color,
      ecLevel: 'M',
      ariaLabel: mode === 'dynamic' ? 'QR Code dinâmico publicado' : 'Prévia do QR Code estático',
    })
      .then((svg) => {
        if (!cancelled) setPreviewSvg(svg);
      })
      .catch(() => {
        if (!cancelled) setPreviewSvg('');
      });

    return () => {
      cancelled = true;
    };
  }, [mode, previewTarget, color]);

  const updateField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldError) {
      setFieldError('');
      setInvalidFieldId(null);
    }
  };

  const resetWizard = () => {
    clearPendingQrDraft();
    setMode('static');
    setStep(0);
    setQrType('url');
    setForm(INITIAL_FORM);
    setColor('#141b2d');
    setExportSize(900);
    setFieldError('');
    setInvalidFieldId(null);
    setPreviewSvg('');
    setPublishedLink(null);
  };

  const validateDynamicInputs = ():
    | { readonly ok: true; readonly name: string; readonly destination: DynamicDestination }
    | { readonly ok: false; readonly error: string; readonly field?: string } => {
    const nameCheck = validateLinkName(form.name);
    if (!nameCheck.ok) {
      return { ok: false, error: nameCheck.error, field: 'name' };
    }
    const candidate =
      qrType === 'url'
        ? { type: 'url', url: form.url }
        : qrType === 'text'
          ? { type: 'text', text: form.text }
          : { type: 'whatsapp', phone: form.phone, message: form.message };
    const destCheck = validateDynamicDestination(candidate);
    if (!destCheck.ok) {
      return destCheck;
    }
    return { ok: true, name: nameCheck.name, destination: destCheck.destination };
  };

  const handlePublishDynamic = async () => {
    const validated = validateDynamicInputs();
    if (!validated.ok) {
      setFieldError(validated.error);
      setInvalidFieldId(validated.field ? `qr-${validated.field}` : null);
      showToast(validated.error, 'error');
      return;
    }

    if (!user) {
      const dynamicType: PendingDynamicType =
        qrType === 'text' || qrType === 'whatsapp' ? qrType : 'url';
      savePendingQrDraft({
        name: form.name,
        destType: dynamicType,
        url: form.url,
        text: form.text,
        phone: form.phone,
        message: form.message,
        qrColor: color,
      });
      window.location.href = `/api/v1/auth/sso/login?returnTo=${encodeURIComponent('/gerador-qr-code?modo=dinamico&retomar=1')}`;
      return;
    }

    setIsPublishing(true);
    try {
      const res = await createDynamicLink({
        name: validated.name,
        qrColor: color,
        destination: validated.destination,
        idempotencyKey: crypto.randomUUID(),
      });
      if (!res.ok) {
        setFieldError(res.error);
        showToast(res.error, 'error');
        return;
      }
      clearPendingQrDraft();
      setPublishedLink(res.data.link);
      setStep(3);
      showToast('QR Code dinâmico publicado com endereço permanente.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleNext = () => {
    if (step === 0) {
      if (mode === 'dynamic' && !['url', 'text', 'whatsapp'].includes(qrType)) {
        setQrType('url');
      }
      setStep(1);
      return;
    }

    if (mode === 'dynamic') {
      const validated = validateDynamicInputs();
      if (!validated.ok) {
        setFieldError(validated.error);
        setInvalidFieldId(validated.field ? `qr-${validated.field}` : null);
        showToast(validated.error, 'error');
        if (validated.field) {
          document.getElementById(`qr-${validated.field}`)?.focus();
        }
        return;
      }
      setFieldError('');
      setInvalidFieldId(null);
      if (step === 1) {
        setStep(2);
        return;
      }
      if (step === 2) {
        void handlePublishDynamic();
      }
      return;
    }

    const result = buildQrPayload(toPayloadInput(qrType, form));
    if (!result.ok) {
      setFieldError(result.error);
      setInvalidFieldId(result.field ? `qr-${result.field}` : null);
      showToast(result.error, 'error');
      if (result.field) {
        document.getElementById(`qr-${result.field}`)?.focus();
      }
      return;
    }

    setFieldError('');
    setInvalidFieldId(null);

    if (step === 1) {
      setStep(2);
      return;
    }

    if (step === 2) {
      setStep(3);
      showToast('QR Code gerado localmente e pronto para download.');
    }
  };

  const activeExportPayload =
    mode === 'dynamic'
      ? (publishedLink?.canonicalUrl ?? '')
      : builtPayload?.ok
        ? builtPayload.payload
        : '';

  const handleDownloadSvg = async () => {
    if (!activeExportPayload) {
      showToast('Conclua a geração antes de baixar o QR Code.', 'error');
      return;
    }
    setIsExporting(true);
    try {
      const svg = await generateQrSvg(activeExportPayload, {
        color,
        ecLevel: 'M',
        ariaLabel: 'QR Code gerado pelo Likify',
      });
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const filename =
        mode === 'dynamic' && publishedLink
          ? `likify-${publishedLink.publicId}.svg`
          : `likify-qr-${qrType}.svg`;
      triggerDownload(blobUrl, filename);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      showToast('Arquivo SVG baixado com sucesso.');
    } catch {
      showToast('Não foi possível gerar o arquivo SVG. Tente novamente.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!activeExportPayload) {
      showToast('Conclua a geração antes de baixar o QR Code.', 'error');
      return;
    }
    setIsExporting(true);
    try {
      const dataUrl = await generateQrPngDataUrl(activeExportPayload, {
        color,
        ecLevel: 'M',
        width: exportSize,
      });
      const filename =
        mode === 'dynamic' && publishedLink
          ? `likify-${publishedLink.publicId}-${exportSize}px.png`
          : `likify-qr-${qrType}-${exportSize}px.png`;
      triggerDownload(dataUrl, filename);
      showToast(`Arquivo PNG (${exportSize}×${exportSize} px) baixado com sucesso.`);
    } catch {
      showToast('Não foi possível gerar o arquivo PNG. Tente novamente.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const isPublicSensitiveType = mode === 'static' && (qrType === 'wifi' || qrType === 'vcard');
  const availableTypes = mode === 'dynamic' ? DYNAMIC_TYPE_OPTIONS : STATIC_TYPE_OPTIONS;

  return (
    <>
      <div className="work">
        <section className="panel" aria-label="Configuração do QR Code">
          <div className="stepper" role="list" aria-label="Etapas">
            {STEP_LABELS.map((label, index) => (
              <div key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                {index > 0 && <span className="line" aria-hidden="true" />}
                <span
                  role="listitem"
                  className={`step${index === step ? ' active' : index < step ? ' done' : ''}`}
                  aria-current={index === step ? 'step' : undefined}
                >
                  <i aria-hidden="true">{index < step ? <Check size={14} /> : index + 1}</i>
                  {label}
                </span>
              </div>
            ))}
          </div>

          {step === 0 && (
            <>
              <h3>Escolha como seu QR vai funcionar</h3>
              <div className="optgrid" role="group" aria-label="Modo do QR Code">
                <button
                  type="button"
                  className={`opt${mode === 'static' ? ' selected' : ''}`}
                  aria-pressed={mode === 'static'}
                  onClick={() => {
                    setMode('static');
                    setPublishedLink(null);
                    setFieldError('');
                  }}
                >
                  <span>Estático</span>
                  <small>
                    Grava o conteúdo diretamente na imagem. Não pode ser alterado após impressão.
                    Sem cadastro.
                  </small>
                </button>
                <button
                  type="button"
                  className={`opt${mode === 'dynamic' ? ' selected' : ''}`}
                  aria-pressed={mode === 'dynamic'}
                  onClick={() => {
                    setMode('dynamic');
                    if (!['url', 'text', 'whatsapp'].includes(qrType)) {
                      setQrType('url');
                    }
                    setFieldError('');
                  }}
                >
                  <span>Dinâmico</span>
                  <small>
                    Troque o destino sem reimprimir. Requer conta Satortenet gratuita e internet
                    ativa.
                  </small>
                </button>
              </div>

              <h3>O que deseja compartilhar?</h3>
              <div className="optgrid" role="group" aria-label="Tipo de conteúdo">
                {availableTypes.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`opt${qrType === option.id ? ' selected' : ''}`}
                    aria-pressed={qrType === option.id}
                    onClick={() => {
                      setQrType(option.id);
                      setFieldError('');
                      setInvalidFieldId(null);
                    }}
                  >
                    <span>{option.label}</span>
                    <small>{option.description}</small>
                  </button>
                ))}
              </div>

              {mode === 'dynamic' && !user && (
                <div className="dynamic-gate-box">
                  <h4>Crie sua conta gratuita para salvar, publicar e editar seu QR Code.</h4>
                  <p>
                    Você pode preencher o rascunho agora. A URL permanente e o QR Code baixável só
                    são emitidos pelo servidor após login na conta central Satortenet — sem links de
                    prévia falsos.
                  </p>
                </div>
              )}
            </>
          )}

          {step === 1 && (
            <>
              <h3>Adicione o conteúdo</h3>

              {mode === 'dynamic' && (
                <>
                  <label htmlFor="qr-name">Nome para organizar</label>
                  <input
                    id="qr-name"
                    type="text"
                    maxLength={80}
                    value={form.name}
                    placeholder="Ex.: Cardápio das mesas"
                    aria-invalid={invalidFieldId === 'qr-name' ? true : undefined}
                    onChange={(e) => updateField('name', e.target.value)}
                  />
                </>
              )}

              {qrType === 'url' && (
                <>
                  <label htmlFor="qr-url">Endereço do site</label>
                  <input
                    id="qr-url"
                    type="url"
                    value={form.url}
                    placeholder="https://exemplo.com.br"
                    autoComplete="url"
                    aria-invalid={invalidFieldId === 'qr-url' ? true : undefined}
                    onChange={(e) => updateField('url', e.target.value)}
                  />
                </>
              )}

              {qrType === 'text' && (
                <>
                  <label htmlFor="qr-text">Mensagem de texto</label>
                  <textarea
                    id="qr-text"
                    value={form.text}
                    maxLength={2000}
                    placeholder="Escreva a mensagem que aparecerá ao ler o QR Code"
                    aria-invalid={invalidFieldId === 'qr-text' ? true : undefined}
                    onChange={(e) => updateField('text', e.target.value)}
                  />
                  <div className="field-hint">
                    <span>Texto UTF-8 com acentos e quebras de linha suportados.</span>
                    <span>{form.text.length}/2000</span>
                  </div>
                </>
              )}

              {qrType === 'whatsapp' && (
                <>
                  <label htmlFor="qr-phone">Número com DDI e DDD</label>
                  <input
                    id="qr-phone"
                    type="tel"
                    inputMode="tel"
                    value={form.phone}
                    placeholder="5547999990000"
                    aria-invalid={invalidFieldId === 'qr-phone' ? true : undefined}
                    onChange={(e) => updateField('phone', e.target.value)}
                  />
                  <label htmlFor="qr-message">Mensagem opcional</label>
                  <textarea
                    id="qr-message"
                    value={form.message}
                    maxLength={1000}
                    placeholder="Olá! Vim pelo QR Code."
                    onChange={(e) => updateField('message', e.target.value)}
                  />
                </>
              )}

              {mode === 'static' && qrType === 'email' && (
                <>
                  <label htmlFor="qr-email">E-mail de destino</label>
                  <input
                    id="qr-email"
                    type="email"
                    value={form.email}
                    placeholder="contato@exemplo.com.br"
                    aria-invalid={invalidFieldId === 'qr-email' ? true : undefined}
                    onChange={(e) => updateField('email', e.target.value)}
                  />
                  <label htmlFor="qr-subject">Assunto opcional</label>
                  <input
                    id="qr-subject"
                    type="text"
                    value={form.subject}
                    maxLength={160}
                    placeholder="Ex.: Pedido de orçamento"
                    onChange={(e) => updateField('subject', e.target.value)}
                  />
                  <label htmlFor="qr-body">Mensagem opcional</label>
                  <textarea
                    id="qr-body"
                    value={form.body}
                    maxLength={1000}
                    placeholder="Olá, gostaria de saber mais informações."
                    onChange={(e) => updateField('body', e.target.value)}
                  />
                </>
              )}

              {mode === 'static' && qrType === 'wifi' && (
                <>
                  <label htmlFor="qr-ssid">Nome da rede (SSID)</label>
                  <input
                    id="qr-ssid"
                    type="text"
                    value={form.ssid}
                    maxLength={64}
                    placeholder="Ex.: Visitantes_Loja"
                    aria-invalid={invalidFieldId === 'qr-ssid' ? true : undefined}
                    onChange={(e) => updateField('ssid', e.target.value)}
                  />
                  <div className="two-col">
                    <div>
                      <label htmlFor="qr-encryption">Segurança</label>
                      <select
                        id="qr-encryption"
                        value={form.encryption}
                        onChange={(e) =>
                          updateField('encryption', e.target.value as WifiEncryption)
                        }
                      >
                        <option value="WPA">WPA / WPA2 / WPA3</option>
                        <option value="WEP">WEP</option>
                        <option value="nopass">Sem senha</option>
                      </select>
                    </div>
                    {form.encryption !== 'nopass' && (
                      <div>
                        <label htmlFor="qr-password">Senha da rede</label>
                        <input
                          id="qr-password"
                          type="password"
                          value={form.password}
                          maxLength={128}
                          placeholder="Digite a senha"
                          aria-invalid={invalidFieldId === 'qr-password' ? true : undefined}
                          onChange={(e) => updateField('password', e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                  <label className="checkbox-row" htmlFor="qr-hidden">
                    <input
                      id="qr-hidden"
                      type="checkbox"
                      checked={form.hidden}
                      onChange={(e) => updateField('hidden', e.target.checked)}
                    />
                    Rede oculta
                  </label>
                </>
              )}

              {mode === 'static' && qrType === 'vcard' && (
                <>
                  <label htmlFor="qr-fullName">Nome completo</label>
                  <input
                    id="qr-fullName"
                    type="text"
                    value={form.fullName}
                    maxLength={120}
                    placeholder="Ex.: Marina Costa"
                    aria-invalid={invalidFieldId === 'qr-fullName' ? true : undefined}
                    onChange={(e) => updateField('fullName', e.target.value)}
                  />
                  <div className="two-col">
                    <div>
                      <label htmlFor="qr-title">Cargo ou profissão</label>
                      <input
                        id="qr-title"
                        type="text"
                        value={form.title}
                        maxLength={120}
                        placeholder="Ex.: Arquiteta"
                        onChange={(e) => updateField('title', e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="qr-organization">Empresa</label>
                      <input
                        id="qr-organization"
                        type="text"
                        value={form.organization}
                        maxLength={120}
                        placeholder="Ex.: Studio Norte"
                        onChange={(e) => updateField('organization', e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="two-col">
                    <div>
                      <label htmlFor="qr-vcardPhone">Telefone / WhatsApp</label>
                      <input
                        id="qr-vcardPhone"
                        type="tel"
                        value={form.vcardPhone}
                        placeholder="+5547999990000"
                        aria-invalid={invalidFieldId === 'qr-phone' ? true : undefined}
                        onChange={(e) => updateField('vcardPhone', e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="qr-vcardEmail">E-mail</label>
                      <input
                        id="qr-vcardEmail"
                        type="email"
                        value={form.vcardEmail}
                        placeholder="contato@exemplo.com.br"
                        aria-invalid={invalidFieldId === 'qr-email' ? true : undefined}
                        onChange={(e) => updateField('vcardEmail', e.target.value)}
                      />
                    </div>
                  </div>
                  <label htmlFor="qr-website">Site</label>
                  <input
                    id="qr-website"
                    type="url"
                    value={form.website}
                    placeholder="https://exemplo.com.br"
                    aria-invalid={invalidFieldId === 'qr-website' ? true : undefined}
                    onChange={(e) => updateField('website', e.target.value)}
                  />
                  <label htmlFor="qr-note">Observação opcional</label>
                  <textarea
                    id="qr-note"
                    value={form.note}
                    maxLength={300}
                    placeholder="Horário de atendimento ou informações úteis"
                    onChange={(e) => updateField('note', e.target.value)}
                  />
                </>
              )}

              {fieldError && (
                <p className="error-msg" role="alert">
                  {fieldError}
                </p>
              )}

              {isPublicSensitiveType && (
                <div className="alert warning">
                  Qualquer pessoa que escanear este QR Code poderá ler os dados gravados na imagem.
                  Não insira informações confidenciais.
                </div>
              )}

              <div className="alert">
                {mode === 'dynamic' ? (
                  <>
                    <strong>Aviso permanente:</strong> o QR Code dinâmico depende de internet e do
                    serviço ativo para redirecionar. Você poderá editar este destino no painel sem
                    reimprimir.
                  </>
                ) : (
                  <>
                    <strong>Aviso permanente:</strong> QR Codes estáticos não podem ser alterados
                    depois de impressos. Todo o processamento acontece neste navegador — nenhum dado
                    é enviado ao servidor.
                  </>
                )}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h3>Personalize seu QR Code</h3>
              <label id="qr-color-label">Cor dos módulos</label>
              <div className="hstack" role="group" aria-labelledby="qr-color-label">
                {QR_COLORS.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    className={`color-swatch${color === swatch.hex ? ' selected' : ''}`}
                    style={{ backgroundColor: swatch.hex }}
                    aria-label={swatch.label}
                    aria-pressed={color === swatch.hex}
                    onClick={() => setColor(swatch.hex)}
                  >
                    {color === swatch.hex && <Check size={18} aria-hidden="true" />}
                  </button>
                ))}
              </div>

              <label htmlFor="qr-export-size">Resolução do download PNG</label>
              <select
                id="qr-export-size"
                value={exportSize}
                onChange={(e) => setExportSize(Number(e.target.value) as QrExportSize)}
              >
                {QR_EXPORT_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} × {size} px
                  </option>
                ))}
              </select>

              <div className="alert">
                Margem silenciosa de 4 módulos aplicada automaticamente para garantir leitura
                confiável. Teste o código com a câmera do celular antes de imprimir em escala.
              </div>

              {mode === 'dynamic' && !user && (
                <div className="dynamic-gate-box">
                  <h4>Crie sua conta gratuita para salvar, publicar e editar seu QR Code.</h4>
                  <p>
                    Ao continuar, seu rascunho atual fica salvo temporariamente neste navegador e é
                    restaurado após o login na conta Satortenet.{' '}
                    {!ssoConfigured &&
                      '(Neste ambiente local, a conexão com o servidor de contas ainda não está ativa.)'}
                  </p>
                </div>
              )}

              {mode === 'static' && builtPayload?.ok && builtPayload.densityWarning && (
                <div className="alert warning">
                  Este conteúdo ({builtPayload.byteLength} bytes) gera um QR Code mais denso.
                  Imprima em tamanho maior ou prefira um QR dinâmico curto.
                </div>
              )}

              {fieldError && (
                <p className="error-msg" role="alert">
                  {fieldError}
                </p>
              )}
            </>
          )}

          {step === 3 && (
            <>
              <h3>{mode === 'dynamic' ? 'QR Code dinâmico publicado' : 'QR Code gerado'}</h3>
              <p className="space">
                {mode === 'dynamic' && publishedLink
                  ? 'Seu endereço permanente foi reservado no servidor. Baixe o código e edite o destino no painel sempre que precisar, sem reimprimir.'
                  : 'Baixe a imagem em PNG para uso digital ou SVG vetorial para impressão sem perda de qualidade. Teste a leitura antes de divulgar.'}
              </p>
              {mode === 'dynamic' && publishedLink && (
                <div className="preview-link space">{publishedLink.canonicalUrl}</div>
              )}
              <div className="hstack space">
                <button
                  type="button"
                  className="btn"
                  disabled={isExporting}
                  onClick={handleDownloadPng}
                >
                  Baixar PNG
                </button>
                <button
                  type="button"
                  className="btn light"
                  disabled={isExporting}
                  onClick={handleDownloadSvg}
                >
                  Baixar SVG
                </button>
                {mode === 'dynamic' && (
                  <a className="btn ghost" href="/painel">
                    Gerenciar no painel
                  </a>
                )}
              </div>
              {mode === 'static' && (
                <div className="alert warning space">
                  QR Code estático: para alterar o conteúdo no futuro será necessário gerar e
                  imprimir um novo código.
                </div>
              )}
            </>
          )}

          <div className="btnrow">
            {step > 0 && step < 3 ? (
              <button
                type="button"
                className="btn light"
                onClick={() => {
                  setStep((prev) => prev - 1);
                  setFieldError('');
                }}
              >
                Voltar
              </button>
            ) : (
              <a className="btn light" href="/">
                Cancelar
              </a>
            )}

            {step < 3 && (
              <button type="button" className="btn" disabled={isPublishing} onClick={handleNext}>
                {step === 2
                  ? mode === 'dynamic'
                    ? user
                      ? isPublishing
                        ? 'Publicando…'
                        : 'Publicar QR dinâmico'
                      : 'Entrar e publicar'
                    : 'Gerar QR Code'
                  : 'Continuar'}
              </button>
            )}

            {step === 3 && (
              <button type="button" className="btn light" onClick={resetWizard}>
                Criar outro
              </button>
            )}
          </div>
        </section>

        <aside className="panel right" aria-label="Prévia do QR Code">
          <div className="hstack">
            <span className="ico compact" aria-hidden="true">
              {mode === 'dynamic' && !publishedLink ? <Lock size={20} /> : <QrCode size={20} />}
            </span>
            <div>
              <h3 style={{ fontSize: 18 }}>Prévia</h3>
              <span className="note">
                {mode === 'dynamic'
                  ? publishedLink
                    ? 'Dinâmico · publicado'
                    : 'Dinâmico · não publicado'
                  : 'Estático · gerado neste navegador'}
              </span>
            </div>
          </div>

          <div className="qrbox">
            {mode === 'dynamic' && !publishedLink ? (
              <div className="qr-placeholder">
                <Lock size={28} aria-hidden="true" />
                <span>
                  O QR dinâmico real só é gerado após autenticação e publicação no servidor.
                </span>
              </div>
            ) : previewSvg ? (
              <img
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewSvg)}`}
                alt="Prévia do QR Code gerado"
                style={{ width: '100%', height: '100%', display: 'block' }}
              />
            ) : (
              <div className="qr-placeholder">
                <QrCode size={28} aria-hidden="true" />
                <span>Preencha um conteúdo válido para visualizar o QR Code.</span>
              </div>
            )}
          </div>

          {mode === 'static' ? (
            <>
              <div className="preview-link">
                {builtPayload?.ok
                  ? isPublicSensitiveType
                    ? 'Dados incluídos diretamente na imagem (conteúdo sensível oculto na prévia).'
                    : builtPayload.payload
                  : 'Aguardando conteúdo válido.'}
              </div>
              <div className="field-hint">
                <span>Capacidade técnica (ECC M)</span>
                <span>
                  {byteLength} / {QR_MAX_UTF8_BYTES_ECC_M} bytes
                </span>
              </div>
            </>
          ) : (
            <div className="preview-link">
              {publishedLink
                ? publishedLink.canonicalUrl
                : 'Endereço permanente emitido após publicação autenticada.'}
            </div>
          )}

          <p className="note space">
            {mode === 'dynamic'
              ? 'Nenhuma URL ou código de prévia distribuível é criado sem conta.'
              : 'Ao imprimir, o conteúdo do código permanece fixo e funciona sem depender do Likify.'}
          </p>
        </aside>
      </div>

      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}
