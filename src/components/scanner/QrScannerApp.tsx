import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  QrCode,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { validateExternalUrl } from '../../domain/qr';
import { Toast, type ToastMessage } from '../ui/Toast';

type ScanKind = 'likify' | 'url' | 'vcard' | 'text';

interface ScanResult {
  readonly raw: string;
  readonly kind: ScanKind;
  readonly safeHref?: string;
  readonly hostLabel?: string;
  readonly label: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

function classifyScan(raw: string): ScanResult {
  const trimmed = raw.trim();
  if (/^BEGIN:VCARD/i.test(trimmed)) {
    const fnMatch = trimmed.match(/^FN[^:]*:(.+)$/im);
    const name = fnMatch?.[1]?.trim() || 'Contato';
    return {
      raw: trimmed,
      kind: 'vcard',
      label: `Contato vCard: ${name}`,
    };
  }

  const urlCheck = validateExternalUrl(trimmed);
  if (urlCheck.ok) {
    try {
      const parsed = new URL(urlCheck.normalizedUrl);
      const isLikifyHost =
        parsed.hostname === 'likify.satortenet.com' ||
        parsed.origin === (typeof window !== 'undefined' ? window.location.origin : '');
      const isLikifyPath = /^\/(c|p|q)\/[A-Za-z0-9_-]{8,32}$/.test(parsed.pathname);
      if (isLikifyHost && isLikifyPath) {
        const typeLabel = parsed.pathname.startsWith('/c/')
          ? 'Cartão digital Likify'
          : parsed.pathname.startsWith('/p/')
            ? 'Página de links Likify'
            : 'QR Code dinâmico Likify';
        return {
          raw: trimmed,
          kind: 'likify',
          safeHref: parsed.pathname + parsed.search,
          hostLabel: parsed.hostname + parsed.pathname,
          label: typeLabel,
        };
      }
      return {
        raw: trimmed,
        kind: 'url',
        safeHref: urlCheck.normalizedUrl,
        hostLabel: parsed.hostname,
        label: 'Link externo',
      };
    } catch {
      // fall through to plain text
    }
  }

  return {
    raw: trimmed,
    kind: 'text',
    label: 'Texto lido do QR Code',
  };
}

export function QrScannerApp() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef(0);

  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  const showToast = useCallback((text: string, variant: 'success' | 'error' = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, variant });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleDecoded = useCallback(
    (rawValue: string) => {
      stopCamera();
      setResult(classifyScan(rawValue));
      showToast('QR Code lido com sucesso.');
    },
    [showToast, stopCamera],
  );

  const startCamera = useCallback(async () => {
    setCameraError('');
    setResult(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Seu navegador não liberou acesso à câmera. Use a opção "Ler QR de uma imagem" logo abaixo.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      await video.play();
      setScanning(true);

      let detector: BarcodeDetectorLike | null = null;
      const BD = (
        window as Window & {
          BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
        }
      ).BarcodeDetector;
      if (BD) {
        try {
          detector = new BD({ formats: ['qr_code'] });
        } catch {
          detector = null;
        }
      }

      const tick = async (ts: number) => {
        if (!streamRef.current || !videoRef.current) return;
        if (ts - lastScanRef.current >= 160 && videoRef.current.readyState >= 2) {
          lastScanRef.current = ts;
          try {
            if (detector) {
              const found = await detector.detect(videoRef.current);
              const raw = found[0]?.rawValue?.trim();
              if (raw) {
                handleDecoded(raw);
                return;
              }
            }
            const canvas = canvasRef.current;
            if (canvas) {
              const vw = videoRef.current.videoWidth;
              const vh = videoRef.current.videoHeight;
              if (vw > 0 && vh > 0) {
                const scale = Math.min(1, 640 / Math.max(vw, vh));
                const w = Math.max(1, Math.round(vw * scale));
                const h = Math.max(1, Math.round(vh * scale));
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(videoRef.current, 0, 0, w, h);
                  const imgData = ctx.getImageData(0, 0, w, h);
                  const code = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
                  if (code?.data) {
                    handleDecoded(code.data);
                    return;
                  }
                }
              }
            }
          } catch {
            // keep scanning silently on transient frame decode errors
          }
        }
        rafRef.current = requestAnimationFrame((nextTs) => {
          void tick(nextTs);
        });
      };

      rafRef.current = requestAnimationFrame((nextTs) => {
        void tick(nextTs);
      });
    } catch {
      stopCamera();
      setCameraError(
        'Não foi possível abrir a câmera. Verifique a permissão do navegador ou escolha uma imagem com QR Code.',
      );
    }
  }, [handleDecoded, stopCamera]);

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setCameraError('');
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = objectUrl;
      await img.decode();

      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Falha ao ler imagem.');
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (!code?.data) {
        showToast('Nenhum QR Code encontrado nesta imagem.', 'error');
        return;
      }
      handleDecoded(code.data);
    } catch {
      showToast('Não foi possível decodificar a imagem selecionada.', 'error');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handleCopy = async () => {
    if (!result || !navigator.clipboard) {
      showToast('Selecione e copie o conteúdo exibido.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(result.raw);
      showToast('Conteúdo copiado.');
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const handleDownloadVCard = () => {
    if (!result) return;
    const blob = new Blob([result.raw], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'contato.vcf';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Arquivo de contato baixado.');
  };

  return (
    <div className="scanner-shell">
      <section className="panel scanner-stage" aria-label="Leitor de QR Code">
        <div className={`scanner-viewport${scanning ? ' active' : ''}`}>
          <video ref={videoRef} className="scanner-video" playsInline muted autoPlay />
          <canvas ref={canvasRef} hidden />
          {!scanning && (
            <div className="scanner-idle">
              <QrCode size={48} aria-hidden="true" />
              <p>Aponte a câmera para qualquer QR Code ou cartão digital Likify.</p>
            </div>
          )}
          {scanning && <div className="scanner-frame" aria-hidden="true" />}
        </div>

        {cameraError && (
          <p className="error-msg" role="alert" style={{ marginTop: 12 }}>
            {cameraError}
          </p>
        )}

        <div className="scanner-actions">
          {!scanning ? (
            <button type="button" className="btn" onClick={() => void startCamera()}>
              <Camera size={18} aria-hidden="true" />
              Abrir câmera
            </button>
          ) : (
            <button type="button" className="btn light" onClick={stopCamera}>
              <CameraOff size={18} aria-hidden="true" />
              Parar câmera
            </button>
          )}

          <label className="btn light scanner-upload-btn">
            <ImagePlus size={18} aria-hidden="true" />
            Ler QR de uma imagem
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => void handleImageUpload(e)}
            />
          </label>
        </div>

        <p className="note" style={{ textAlign: 'center', marginTop: 10 }}>
          A leitura acontece localmente no seu aparelho. Nenhuma imagem da câmera é enviada ao
          servidor.
        </p>
      </section>

      {result && (
        <section className="panel scanner-result" role="status" aria-live="polite">
          <div className="eyebrow">{result.label}</div>

          {result.kind === 'url' && result.hostLabel && (
            <div className="scanner-safety">
              <ShieldAlert size={18} aria-hidden="true" />
              <span>
                Destino externo: <strong>{result.hostLabel}</strong>. Confira o endereço antes de
                abrir.
              </span>
            </div>
          )}

          <div className="preview-link space">{result.hostLabel || result.raw}</div>

          <div className="scanner-result-actions">
            {result.kind === 'likify' && result.safeHref && (
              <a className="btn" href={result.safeHref}>
                <ExternalLink size={16} aria-hidden="true" />
                Abrir agora
              </a>
            )}
            {result.kind === 'url' && result.safeHref && (
              <a className="btn" href={result.safeHref} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} aria-hidden="true" />
                Abrir link
              </a>
            )}
            {result.kind === 'vcard' && (
              <button type="button" className="btn" onClick={handleDownloadVCard}>
                <Download size={16} aria-hidden="true" />
                Salvar contato (.vcf)
              </button>
            )}
            <button type="button" className="btn light" onClick={() => void handleCopy()}>
              <Copy size={16} aria-hidden="true" />
              Copiar
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setResult(null);
                void startCamera();
              }}
            >
              <RotateCcw size={16} aria-hidden="true" />
              Escanear outro
            </button>
          </div>
        </section>
      )}

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}
