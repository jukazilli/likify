import { useEffect, useState } from 'react';
import { Check, Download, PlusSquare, Share, Smartphone } from 'lucide-react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export function InstallGuideApp() {
  const [platform, setPlatform] = useState<'android' | 'ios' | 'desktop'>('desktop');
  const [isStandalone, setIsStandalone] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/i.test(ua)) setPlatform('ios');
    else if (/Android/i.test(ua)) setPlatform('android');
    else setPlatform('desktop');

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

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
      setInstallPrompt(null);
    }
  };

  return (
    <div className="install-wrap">
      {(isStandalone || installed) && (
        <div className="panel install-status">
          <Check size={20} aria-hidden="true" />
          <span>Likify já está instalado neste dispositivo.</span>
          <a className="btn small" href="/carteira">
            Abrir Carteira
          </a>
        </div>
      )}

      {!isStandalone && !installed && installPrompt && (
        <div className="panel install-cta-box">
          <Smartphone size={28} aria-hidden="true" style={{ color: 'var(--violet)' }} />
          <div>
            <h2>Instalação rápida detectada</h2>
            <p className="muted">
              Seu navegador suporta instalação direta em 1 toque, sem ocupar espaço de loja.
            </p>
          </div>
          <button type="button" className="btn" onClick={handleInstall}>
            <Download size={16} aria-hidden="true" />
            Instalar Likify agora
          </button>
        </div>
      )}

      <div className="install-grid">
        <section
          className={`panel install-card${platform === 'android' ? ' highlighted' : ''}`}
          aria-labelledby="android-title"
        >
          <div className="eyebrow">Android (Chrome / Edge)</div>
          <h2 id="android-title">Como instalar no Android</h2>
          <ol className="install-steps">
            <li>
              <strong>1. Abra no Chrome:</strong> acesse <code>likify.satortenet.com/carteira</code>{' '}
              no Google Chrome ou Microsoft Edge.
            </li>
            <li>
              <strong>2. Toque em Instalar:</strong> use o botão{' '}
              <em>&ldquo;Instalar Likify agora&rdquo;</em> acima ou toque no menu <strong>⋮</strong>{' '}
              (três pontos) no canto superior direito.
            </li>
            <li>
              <strong>3. Confirme:</strong> selecione <strong>Adicionar à tela inicial</strong> ou{' '}
              <strong>Instalar app</strong>. O ícone roxo do Likify aparecerá junto aos seus apps.
            </li>
          </ol>
        </section>

        <section
          className={`panel install-card${platform === 'ios' ? ' highlighted' : ''}`}
          aria-labelledby="ios-title"
        >
          <div className="eyebrow">Apple iPhone / iPad (Safari)</div>
          <h2 id="ios-title">Como instalar no iPhone</h2>
          <p className="note">
            A Apple não permite botão de instalação automática no iOS — basta seguir os 3 passos no
            Safari:
          </p>
          <ol className="install-steps">
            <li>
              <Share size={15} aria-hidden="true" /> <strong>1. Abra no Safari</strong> e toque no
              botão <strong>Compartilhar</strong> (quadrado com seta para cima na barra inferior).
            </li>
            <li>
              <PlusSquare size={15} aria-hidden="true" /> <strong>2. Role as opções</strong> e toque
              em <strong>Adicionar à Tela de Início</strong>.
            </li>
            <li>
              <strong>3. Toque em Adicionar</strong> no canto superior direito. Pronto! Sua Carteira
              Likify abre em tela cheia em 1 toque.
            </li>
          </ol>
        </section>
      </div>

      <section className="panel" style={{ marginTop: 18 }}>
        <h2 style={{ fontSize: 18 }}>Sobre Google Wallet e Apple Wallet</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          A <strong>Carteira PWA do Likify</strong> já funciona gratuitamente no Android e no iPhone
          com acesso offline ao seu cartão 3D e QR Code. A integração nativa com{' '}
          <strong>Google Wallet</strong> (gratuita) já está implementada no servidor via JWT RS256 e
          é ativada assim que o identificador oficial do Google Wallet Console for vinculado; a
          integração com <strong>Apple Wallet (.pkpass)</strong> depende de assinatura paga Apple
          Developer (US$ 99/ano) e está planejada para uma etapa futura.
        </p>
        <p className="note" style={{ marginTop: 8 }}>
          Por segurança, o aplicativo em modo offline armazena apenas o shell visual e os cartões da
          sua carteira. QR Codes dinâmicos (/q/) e ações da conta sempre consultam o servidor em
          tempo real.
        </p>
      </section>
    </div>
  );
}
