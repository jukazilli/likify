import { useState } from 'react';

interface DynamicDemoSectionProps {
  readonly qrSvg: string;
}

const DEMO_DESTINATIONS = [
  {
    label: 'Cardápio A',
    title: 'Cardápio A',
    detail: 'https://exemplo.com.br/cardapio-almoco',
  },
  {
    label: 'Cardápio B',
    title: 'Cardápio B',
    detail: 'https://exemplo.com.br/cardapio-jantar',
  },
  {
    label: 'Mensagem',
    title: 'Mensagem',
    detail: 'Aviso exibido: "Hoje atendemos até 22h."',
  },
] as const;

export function DynamicDemoSection({ qrSvg }: DynamicDemoSectionProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const current = DEMO_DESTINATIONS[selectedIndex] ?? DEMO_DESTINATIONS[0];

  return (
    <div className="swap">
      <div>
        <div className="qr-art">
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
            alt="QR Code ilustrativo fixo"
            style={{ width: '100%', height: '100%', display: 'block' }}
          />
        </div>
        <p className="note" style={{ marginTop: 8, textAlign: 'center' }}>
          Imagem fixa
        </p>
      </div>
      <div>
        <div className="smallcap">Destino atual (conceito)</div>
        <h3 style={{ marginTop: 4 }}>{current.title}</h3>
        <div className="switches" role="group" aria-label="Simular troca de destino">
          {DEMO_DESTINATIONS.map((dest, idx) => (
            <button
              key={dest.label}
              type="button"
              className={`chip${selectedIndex === idx ? ' active' : ''}`}
              aria-pressed={selectedIndex === idx}
              onClick={() => setSelectedIndex(idx)}
            >
              {dest.label}
            </button>
          ))}
        </div>
        <p className="note break">{current.detail}</p>
        <p className="note" style={{ marginTop: 8 }}>
          Exemplo conceitual local. Na publicação real, o QR Code dinâmico exige conta Satortenet
          gratuita.
        </p>
      </div>
    </div>
  );
}
