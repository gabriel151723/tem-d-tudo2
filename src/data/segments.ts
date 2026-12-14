import heroIndustrialPartsImg from '../assets/images/hero_industrial_parts_1797196472971.webp';
import segmentHeavyDieselImg from '../assets/images/segment_heavy_diesel_1796611841756.webp';
import segmentAgroYellowImg from '../assets/images/segment_agro_yellow_1796611841657.webp';
import segmentHydraulicHosesImg from '../assets/images/segment_hydraulic_hoses_1796611843790.webp';
import segmentLightMarineImg from '../assets/images/segment_light_marine_1796611844298.webp';

export type QuoteSegmentId =
  | 'linha-pesada'
  | 'agricola-amarela'
  | 'mangueiras-hidraulicas'
  | 'utilitarios-leves-nautica';

export interface QuickPartSuggestion {
  label: string;
  itemType: 'part' | 'service';
}

export interface QuoteSegment {
  id: QuoteSegmentId;
  title: string;
  shortLabel: string;
  description: string;
  image: string;
  imageAlt: string;
  vehiclePlaceholder: string;
  partPlaceholder: string;
  quickParts: readonly QuickPartSuggestion[];
}

export const DEFAULT_QUICK_PARTS: readonly QuickPartSuggestion[] = [
  { label: 'Kit de filtros', itemType: 'part' },
  { label: 'Mangueira hidráulica prensada sob medida', itemType: 'service' },
  { label: 'Kit embreagem', itemType: 'part' },
  { label: 'Bomba hidráulica', itemType: 'part' },
  { label: 'Jogo de pastilhas e discos de freio', itemType: 'part' },
] as const;

export const HERO_MEDIA = {
  image: heroIndustrialPartsImg,
  alt: 'Bancada industrial com engrenagens de aço, filtros diesel pesados e mangueira hidráulica de alta pressão prensada com conexão metálica.',
  fallbackTitle: 'Tem de Tudo Auto Peças e Serviços',
} as const;

export const QUOTE_SEGMENTS: readonly QuoteSegment[] = [
  {
    id: 'linha-pesada',
    title: 'Linha Pesada & Diesel',
    shortLabel: 'Linha Pesada & Diesel',
    description:
      'Peças de motor, freio a ar, embreagem, transmissão e filtros para caminhões e ônibus.',
    image: segmentHeavyDieselImg,
    imageAlt:
      'Caminhão rodoviário pesado e frota diesel estacionados em terminal de cargas ao entardecer.',
    vehiclePlaceholder: 'Ex.: Mercedes-Benz Atego 2426, Scania R450 ou Volvo FH 540',
    partPlaceholder:
      'Ex.: Kit embreagem, válvula de freio a ar, filtro separador ou código original (OEM)...',
    quickParts: [
      { label: 'Kit embreagem', itemType: 'part' },
      { label: 'Válvula de freio a ar', itemType: 'part' },
      { label: 'Kit de filtros diesel', itemType: 'part' },
      { label: 'Bomba d’água', itemType: 'part' },
      { label: 'Turbina / intercooler', itemType: 'part' },
    ],
  },
  {
    id: 'agricola-amarela',
    title: 'Máquinas Agrícolas & Linha Amarela',
    shortLabel: 'Agrícolas & Linha Amarela',
    description:
      'Componentes mecânicos, bombas e filtros para tratores, escavadeiras e motoniveladoras.',
    image: segmentAgroYellowImg,
    imageAlt:
      'Escavadeira hidráulica amarela e trator agrícola em operação no campo sob luz natural.',
    vehiclePlaceholder: 'Ex.: Trator Valtra BH180, Escavadeira CAT 320 ou Motoniveladora',
    partPlaceholder:
      'Ex.: Bomba hidráulica, kit de filtros, retentores, buchas ou código da máquina...',
    quickParts: [
      { label: 'Bomba hidráulica', itemType: 'part' },
      { label: 'Kit de filtros de revisão', itemType: 'part' },
      { label: 'Kit de retentores e vedações', itemType: 'part' },
      { label: 'Pinos e buchas', itemType: 'part' },
      { label: 'Mangueira hidráulica prensada', itemType: 'service' },
    ],
  },
  {
    id: 'mangueiras-hidraulicas',
    title: 'Mangueiras Hidráulicas Sob Medida',
    shortLabel: 'Mangueiras Hidráulicas',
    description:
      'Prensagem de alta pressão 2SN e 4SH com conexões JIC e terminais reforçados sob medida.',
    image: segmentHydraulicHosesImg,
    imageAlt:
      'Mangueiras hidráulicas de alta pressão com trama de aço e conexões JIC recém-prensadas em bancada industrial.',
    vehiclePlaceholder: 'Ex.: Escavadeira, Caminhão Munck, Basculante ou Prensa Hidráulica',
    partPlaceholder:
      'Ex.: Mangueira 2SN 1/2 pol, 2 metros, terminal JIC 37° fêmea giratória nas duas pontas...',
    quickParts: [
      { label: 'Prensagem de mangueira 2SN sob medida', itemType: 'service' },
      { label: 'Prensagem de mangueira 4SH alta pressão', itemType: 'service' },
      { label: 'Terminais JIC 37° fêmea giratória', itemType: 'part' },
      { label: 'Engate rápido hidráulico', itemType: 'part' },
      { label: 'Adaptadores e conexões hidráulicas', itemType: 'part' },
    ],
  },
  {
    id: 'utilitarios-leves-nautica',
    title: 'Utilitários, Linha Leve & Embarcações',
    shortLabel: 'Utilitários, Leve & Náutica',
    description:
      'Peças para pick-ups, vans comerciais, carros de passeio e motores marítimos de trabalho.',
    image: segmentLightMarineImg,
    imageAlt:
      'Pick-up utilitária prata estacionada em cais costeiro com embarcações atracadas ao fundo.',
    vehiclePlaceholder: 'Ex.: Toyota Hilux 2.8 Diesel, Fiat Ducato, Onix ou Motor Marítimo',
    partPlaceholder:
      'Ex.: Amortecedor dianteiro, filtro Racor marítimo, kit correia dentada ou disco de freio...',
    quickParts: [
      { label: 'Kit correia dentada', itemType: 'part' },
      { label: 'Disco e pastilha de freio', itemType: 'part' },
      { label: 'Amortecedor dianteiro', itemType: 'part' },
      { label: 'Filtro Racor marítimo', itemType: 'part' },
      { label: 'Bomba de combustível', itemType: 'part' },
    ],
  },
];

export function getSegmentById(id: QuoteSegmentId | null): QuoteSegment | undefined {
  if (!id) return undefined;
  return QUOTE_SEGMENTS.find((segment) => segment.id === id);
}
